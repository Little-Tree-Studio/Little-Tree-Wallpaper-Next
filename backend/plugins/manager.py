from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import json
import logging
import os
import shutil
import sys
import threading
import traceback
from collections import deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path
from types import ModuleType
from typing import Any

from backend.paths import (
    get_cache_dir,
    get_config_dir,
    get_data_dir,
    get_plugin_cache_dir,
    get_plugin_config_dir,
    get_plugin_data_dir,
    get_plugin_state_path,
    get_plugins_dir,
)

from .context import PluginContext
from .validation import (
    MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_SIZE,
    MAX_FILE_SIZE,
    MAX_JSON_SIZE,
    MAX_MANIFEST_SIZE,
    MAX_PATH_LENGTH,
    MAX_PAYLOAD_SIZE,
    MAX_RESULT_SIZE,
    SAFE_IMAGE_SUFFIXES,
    PluginError,
    PluginValidationError,
    compare_versions,
    json_copy,
    read_package,
    validate_contribution_set,
    validate_identifier,
    validate_manifest,
)

INSTALL_METADATA = ".install.json"
MAX_PLUGIN_LOG_ENTRIES = 200
MAX_PLUGIN_LOG_MESSAGE = 4000
MAX_PLUGIN_ERROR_REPORTS = 20
PLUGIN_LOG_LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _normalize_timestamp(value: Any) -> str | None:
    if not isinstance(value, str) or not value.strip() or len(value) > 64:
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _path_timestamp(path: Path) -> str | None:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(timespec="seconds").replace(
            "+00:00", "Z"
        )
    except OSError:
        return None


def _format_exception(exc: BaseException) -> str:
    return "".join(traceback.format_exception(type(exc), exc, exc.__traceback__)).strip()


class _PluginLogBuffer:
    def __init__(self, max_entries: int = MAX_PLUGIN_LOG_ENTRIES) -> None:
        self._entries: deque[dict[str, Any]] = deque(maxlen=max_entries)
        self._lock = threading.RLock()

    def append(self, level: str, message: str) -> None:
        text = message if isinstance(message, str) else str(message)
        if len(text) > MAX_PLUGIN_LOG_MESSAGE:
            text = f"{text[:MAX_PLUGIN_LOG_MESSAGE - 14]}…[truncated]"
        entry = {"timestamp": _utc_now(), "level": level, "message": text}
        with self._lock:
            self._entries.append(entry)

    def snapshot(self, *, limit: int = 100, level: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            entries = list(self._entries)
        if level is not None:
            entries = [entry for entry in entries if entry["level"] == level]
        return entries[-limit:]

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)


class _PluginLogHandler(logging.Handler):
    def __init__(self, buffer: _PluginLogBuffer) -> None:
        super().__init__(level=logging.DEBUG)
        self._buffer = buffer

    def emit(self, record: logging.LogRecord) -> None:
        try:
            message = record.getMessage()
            if record.exc_info:
                message += "\n" + "".join(traceback.format_exception(*record.exc_info)).strip()
            elif record.exc_text:
                message += "\n" + record.exc_text.strip()
            self._buffer.append(record.levelname, message)
        except Exception:
            self.handleError(record)


def _serialized(method: Any) -> Any:
    @wraps(method)
    def wrapped(self: Any, *args: Any, **kwargs: Any) -> Any:
        with self._operation_lock:
            return method(self, *args, **kwargs)

    return wrapped


@dataclass
class _PluginRecord:
    plugin_id: str
    source_path: Path
    manifest: dict[str, Any] | None = None
    package_hash: str | None = None
    source: str | None = None
    enabled: bool = False
    status: str = "installed"
    error: str | None = None
    module: ModuleType | None = None
    module_name: str | None = None
    context: PluginContext | None = None
    instance: Any = None
    actions: dict[str, Any] = field(default_factory=dict)
    event_subscriptions: dict[str, list[Any]] = field(default_factory=dict)
    contributions: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    started: bool = False
    generation: int = 0
    installed_at: str | None = None
    updated_at: str | None = None
    installed_size_bytes: int = 0
    last_error_at: str | None = None


class PluginManager:
    """Manage explicitly trusted plugins loaded into the application process."""

    def __init__(
        self,
        *,
        data_dir: Path | None = None,
        config_dir: Path | None = None,
        cache_dir: Path | None = None,
        logger: logging.Logger | None = None,
    ) -> None:
        self.data_dir = Path(data_dir) if data_dir is not None else get_data_dir()
        self.config_dir = Path(config_dir) if config_dir is not None else get_config_dir()
        self.cache_dir = Path(cache_dir) if cache_dir is not None else get_cache_dir()
        self.plugins_dir = get_plugins_dir(self.data_dir)
        self.state_path = get_plugin_state_path(self.config_dir)
        self.logger = logger or logging.getLogger("backend.plugins")
        self._lock = threading.RLock()
        self._operation_lock = threading.RLock()
        self._records: dict[str, _PluginRecord] = {}
        self._logs: dict[str, _PluginLogBuffer] = {}
        self._error_reports: dict[str, deque[dict[str, Any]]] = {}
        self._plugin_loggers: dict[str, logging.Logger] = {}
        self._runtime_logger_prefix = f"backend.plugins.runtime.{uuid.uuid4().hex[:8]}"
        self._event_executor = ThreadPoolExecutor(max_workers=8, thread_name_prefix="plugin-event")
        for path in (
            self.plugins_dir,
            self.state_path.parent,
            self.data_dir / "plugin_data",
            self.cache_dir / "plugins",
        ):
            path.mkdir(parents=True, exist_ok=True)
        enabled = self._read_enabled_state()
        self._discover(enabled)
        self._write_state()

    def list_plugins(self) -> dict[str, Any]:
        with self._lock:
            plugins = [
                self._serialize(record) for record in sorted(self._records.values(), key=lambda item: item.plugin_id)
            ]
        summary = {
            "total": len(plugins),
            "enabled": sum(1 for plugin in plugins if plugin["enabled"]),
            "started": sum(1 for plugin in plugins if plugin["status"] == "started"),
            "disabled": sum(1 for plugin in plugins if not plugin["enabled"]),
            "errors": sum(1 for plugin in plugins if plugin["error"] or plugin["status"] == "error"),
        }
        return {"state": "ok", "status": "ok", "error": None, "summary": summary, "plugins": plugins}

    def get_logs(self, plugin_id: str, limit: int = 100, level: str | None = None) -> dict[str, Any]:
        checked_id = validate_identifier(plugin_id, "plugin ID")
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= MAX_PLUGIN_LOG_ENTRIES:
            raise PluginValidationError(f"log limit must be between 1 and {MAX_PLUGIN_LOG_ENTRIES}")
        checked_level: str | None = None
        if level is not None:
            if not isinstance(level, str):
                raise PluginValidationError("log level must be a string")
            checked_level = level.strip().upper()
            if checked_level == "WARN":
                checked_level = "WARNING"
            if checked_level not in PLUGIN_LOG_LEVELS:
                raise PluginValidationError(f"Unsupported log level: {level}")
        with self._lock:
            self._require(checked_id)
            buffer = self._logs.get(checked_id)
        entries = buffer.snapshot(limit=limit, level=checked_level) if buffer is not None else []
        return {
            "state": "ok",
            "status": "ok",
            "error": None,
            "plugin_id": checked_id,
            "logs": entries,
        }

    def clear_logs(self, plugin_id: str) -> dict[str, Any]:
        checked_id = validate_identifier(plugin_id, "plugin ID")
        with self._lock:
            self._require(checked_id)
            buffer = self._logs.get(checked_id)
        if buffer is not None:
            buffer.clear()
        return {
            "state": "ok",
            "status": "ok",
            "error": None,
            "plugin_id": checked_id,
            "logs": [],
        }

    def get_debug_snapshot(self, plugin_id: str) -> dict[str, Any]:
        checked_id = validate_identifier(plugin_id, "plugin ID")
        with self._lock:
            record = self._require(checked_id)
            plugin = self._serialize(record)
        config_dir = get_plugin_config_dir(checked_id, self.config_dir)
        settings, settings_error = self._read_plugin_settings(config_dir)
        storage = {
            "data": self._directory_stats(get_plugin_data_dir(checked_id, self.data_dir)),
            "config": self._directory_stats(config_dir),
            "cache": self._directory_stats(get_plugin_cache_dir(checked_id, self.cache_dir)),
        }
        with self._lock:
            buffer = self._logs.get(checked_id)
            log_count = len(buffer) if buffer is not None else 0
            reports = list(self._error_reports.get(checked_id, ()))
        return {
            "state": "ok",
            "status": "ok",
            "error": None,
            "plugin_id": checked_id,
            "plugin": plugin,
            "settings": settings,
            "settings_error": settings_error,
            "storage": storage,
            "log_count": log_count,
            "error_reports": list(reversed(reports)),
        }

    @_serialized
    def install_package(
        self,
        path: str | Path,
        allow_downgrade: bool = False,
        expected_id: str | None = None,
    ) -> dict[str, Any]:
        plugin_id: str | None = expected_id
        try:
            if expected_id is not None:
                expected_id = validate_identifier(expected_id, "plugin ID")
                plugin_id = expected_id
            package = read_package(Path(path))
            package_id = package.manifest["id"]
            if expected_id is not None and package_id != expected_id:
                raise PluginError(f"Plugin package ID {package_id} does not match target {expected_id}")
            plugin_id = package_id
            comparison: int | None = None
            with self._lock:
                existing = self._records.get(plugin_id)
                if expected_id is not None and existing is None:
                    raise PluginError(f"Plugin is not installed: {expected_id}")
                if existing is not None and existing.enabled:
                    raise PluginError("Cannot install or upgrade an enabled plugin")
                previous_version = existing.manifest.get("version") if existing and existing.manifest else None
                previous_installed_at = existing.installed_at if existing is not None else None
                previous_permissions = set(existing.manifest.get("permissions", [])) if existing and existing.manifest else set()
                if existing is not None and existing.manifest is not None:
                    comparison = compare_versions(package.manifest["version"], existing.manifest["version"])
                    if comparison < 0 and not allow_downgrade:
                        raise PluginError("Plugin downgrade requires allow_downgrade=True")
                preserved_enabled = existing.enabled if existing is not None else False
            target = self.plugins_dir / plugin_id
            if target.is_symlink():
                raise PluginError("Installed plugin directory cannot be a symlink")
            if target.exists() and not target.is_dir():
                raise PluginError("Installed plugin path is not a directory")
            temporary = self.plugins_dir / f".{plugin_id}.{uuid.uuid4().hex}.tmp"
            backup = self.plugins_dir / f".{plugin_id}.{uuid.uuid4().hex}.backup"
            now = _utc_now()
            installed_at = previous_installed_at or now
            change = (
                "installed"
                if existing is None
                else "updated"
                if comparison is not None and comparison > 0
                else "downgraded"
                if comparison is not None and comparison < 0
                else "reinstalled"
            )
            resolved_source = str(Path(path).resolve(strict=False))
            try:
                temporary.mkdir()
                package.extract_to(temporary)
                self._write_json(
                    temporary / INSTALL_METADATA,
                    {
                        "package_hash": package.package_hash,
                        "source": resolved_source,
                        "installed_at": installed_at,
                        "updated_at": now,
                        "version": package.manifest["version"],
                        "previous_version": previous_version,
                    },
                )
                if target.exists():
                    os.replace(target, backup)
                try:
                    os.replace(temporary, target)
                except Exception:
                    if backup.exists():
                        os.replace(backup, target)
                    raise
                shutil.rmtree(backup, ignore_errors=True)
            finally:
                shutil.rmtree(temporary, ignore_errors=True)
                if backup.exists() and not target.exists():
                    os.replace(backup, target)
                else:
                    shutil.rmtree(backup, ignore_errors=True)
            new_permissions = set(package.manifest["permissions"])
            permission_changes = {
                "added": sorted(new_permissions - previous_permissions),
                "removed": sorted(previous_permissions - new_permissions),
            }
            record = _PluginRecord(
                plugin_id,
                target,
                manifest=package.manifest,
                package_hash=package.package_hash,
                source=resolved_source,
                enabled=preserved_enabled,
                installed_at=installed_at,
                updated_at=now,
                installed_size_bytes=self._installed_tree_size(target),
            )
            with self._lock:
                self._records[plugin_id] = record
                self._write_state_locked()
                result = self._serialize(record)
            result.update(
                {
                    "change": change,
                    "previous_version": previous_version,
                    "permission_changes": permission_changes,
                }
            )
            return result
        except Exception as exc:
            self.logger.exception("Plugin installation failed: %s", path)
            return self._error_result(exc, plugin_id)

    @_serialized
    def set_enabled(self, plugin_id: str, enabled: bool) -> dict[str, Any]:
        phase = "enable" if enabled is True else "disable" if enabled is False else "lifecycle"
        try:
            checked_id = validate_identifier(plugin_id, "plugin ID")
            if not isinstance(enabled, bool):
                raise PluginValidationError("enabled must be a boolean")
            with self._lock:
                record = self._require(checked_id)
                if record.enabled == enabled and (not enabled or record.started):
                    return self._serialize(record)
                record.enabled = enabled
                self._write_state_locked()
            if enabled:
                self._load_and_start(record)
            else:
                self._stop_and_unload(record)
            with self._lock:
                return self._serialize(record)
        except Exception as exc:
            self.logger.exception("Failed to set plugin %s enabled=%s", plugin_id, enabled)
            return self._record_error(plugin_id, exc, phase)

    @_serialized
    def reload(self, plugin_id: str) -> dict[str, Any]:
        try:
            checked_id = validate_identifier(plugin_id, "plugin ID")
            with self._lock:
                record = self._require(checked_id)
                enabled = record.enabled
            self._stop_and_unload(record)
            if enabled:
                self._load_and_start(record)
            with self._lock:
                return self._serialize(record)
        except Exception as exc:
            self.logger.exception("Failed to reload plugin %s", plugin_id)
            return self._record_error(plugin_id, exc, "reload")

    @_serialized
    def remove(self, plugin_id: str) -> dict[str, Any]:
        try:
            checked_id = validate_identifier(plugin_id, "plugin ID")
            with self._lock:
                record = self._require(checked_id)
                if record.enabled:
                    raise PluginError("Disable the plugin before removing it")
            self._stop_and_unload(record)
            shutil.rmtree(record.source_path)
            for path in (
                get_plugin_data_dir(checked_id, self.data_dir),
                get_plugin_config_dir(checked_id, self.config_dir),
                get_plugin_cache_dir(checked_id, self.cache_dir),
            ):
                shutil.rmtree(path, ignore_errors=True)
            with self._lock:
                self._records.pop(checked_id, None)
                buffer = self._logs.get(checked_id)
                if buffer is not None:
                    buffer.clear()
                self._error_reports.pop(checked_id, None)
                self._write_state_locked()
            return {
                "id": checked_id,
                "enabled": False,
                "state": "removed",
                "status": "removed",
                "error": None,
                "manifest": record.manifest,
                "contributions": {},
                "package_hash": record.package_hash,
                "source": record.source,
                "installed_at": record.installed_at,
                "updated_at": record.updated_at,
                "installed_size_bytes": 0,
                "actions": [],
            }
        except Exception as exc:
            self.logger.exception("Failed to remove plugin %s", plugin_id)
            return self._record_error(plugin_id, exc, "remove")

    @_serialized
    def invoke(self, plugin_id: str, action: str, payload: Any = None) -> dict[str, Any]:
        action_name = action if isinstance(action, str) else None
        try:
            checked_id = validate_identifier(plugin_id, "plugin ID")
            checked_action = validate_identifier(action, "action ID", max_length=80)
            action_name = checked_action
            checked_payload = json_copy(payload, limit=MAX_PAYLOAD_SIZE, label="action payload")
            with self._lock:
                record = self._require(checked_id)
                if not record.enabled or not record.started:
                    raise PluginError("Plugin is not enabled and started")
                callback = record.actions.get(checked_action)
                if callback is None:
                    raise PluginError(f"Unknown plugin action: {checked_action}")
            future = self._event_executor.submit(callback, checked_payload)
            try:
                result = future.result(timeout=30)
            except FutureTimeoutError as exc:
                future.cancel()
                raise PluginError("Plugin action timed out after 30 seconds") from exc
            checked_result = json_copy(result, limit=MAX_RESULT_SIZE, label="action result")
            return {
                "state": "enabled",
                "status": "ok",
                "error": None,
                "manifest": record.manifest,
                "contributions": record.contributions,
                "package_hash": record.package_hash,
                "source": record.source,
                "result": checked_result,
            }
        except Exception as exc:
            self.logger.exception("Plugin action failed: %s.%s", plugin_id, action)
            details = {"action": action_name} if action_name else None
            return self._operation_error(plugin_id, exc, phase="action", details=details)

    @_serialized
    def start_enabled(self) -> dict[str, Any]:
        with self._lock:
            records = [record for record in self._records.values() if record.enabled]
        results = []
        for record in records:
            try:
                self._load_and_start(record)
                with self._lock:
                    results.append(self._serialize(record))
            except Exception as exc:
                self.logger.exception("Failed to start plugin %s", record.plugin_id)
                results.append(self._record_error(record.plugin_id, exc, "startup"))
        return {"state": "ok", "status": "ok", "error": None, "plugins": results}

    @_serialized
    def shutdown(self) -> dict[str, Any]:
        with self._lock:
            records = list(self._records.values())
        results = []
        for record in records:
            try:
                self._stop_and_unload(record)
                with self._lock:
                    results.append(self._serialize(record))
            except Exception as exc:
                self.logger.exception("Failed to stop plugin %s", record.plugin_id)
                results.append(self._record_error(record.plugin_id, exc))
        self._event_executor.shutdown(wait=False, cancel_futures=True)
        return {"state": "ok", "status": "ok", "error": None, "plugins": results}

    def publish_event(self, event: str, payload: Any = None) -> dict[str, Any]:
        """Deliver a JSON event to started plugins without failing the host."""
        checked_event = validate_identifier(event, "event name", max_length=80)
        checked_payload = json_copy(payload, limit=MAX_PAYLOAD_SIZE, label="event payload")
        with self._lock:
            targets = [
                (record.plugin_id, callback)
                for record in self._records.values()
                if record.enabled and record.started
                for callback in record.event_subscriptions.get(checked_event, [])
            ]
        delivered = 0
        errors: list[str] = []
        futures: list[tuple[str, Any]] = []
        for plugin_id, callback in targets:
            try:
                future = self._event_executor.submit(
                    callback, json_copy(checked_payload, label="event payload")
                )
                futures.append((plugin_id, future))
            except Exception as exc:
                errors.append(f"{plugin_id}: {exc}")
                self._report_error(plugin_id, "event", exc, event=checked_event)
                self.logger.exception("Failed to schedule plugin event callback: %s.%s", plugin_id, checked_event)
        for plugin_id, future in futures:
            try:
                future.result(timeout=5)
                delivered += 1
            except FutureTimeoutError:
                future.cancel()
                errors.append(f"{plugin_id}: event callback timed out")
                self._add_error_report(
                    plugin_id,
                    "event",
                    "Event callback timed out after 5 seconds",
                    context={"event": checked_event},
                )
                self._log(plugin_id, "ERROR", f"Event callback timed out after 5 seconds: {checked_event}")
            except Exception as exc:
                errors.append(f"{plugin_id}: {exc}")
                self._report_error(plugin_id, "event", exc, event=checked_event)
                self.logger.exception("Plugin event callback failed: %s.%s", plugin_id, checked_event)
        return {"event": checked_event, "delivered": delivered, "errors": errors}

    def _discover(self, enabled: set[str]) -> None:
        for directory in sorted(self.plugins_dir.iterdir()):
            if not directory.is_dir() or directory.name.startswith("."):
                continue
            plugin_id = directory.name
            record = _PluginRecord(plugin_id, directory, enabled=plugin_id in enabled)
            try:
                validate_identifier(plugin_id, "installed plugin folder")
                manifest_path = directory / "plugin.json"
                raw = json.loads(manifest_path.read_text(encoding="utf-8"))
                files, tree_size = self._validate_installed_tree(directory)
                manifest = validate_manifest(raw, available_files=files, source_path=directory)
                if manifest["id"] != plugin_id:
                    raise PluginValidationError("Installed folder name does not match manifest ID")
                metadata = self._read_install_metadata(directory)
                fallback_time = _path_timestamp(manifest_path) or _utc_now()
                record.manifest = manifest
                record.package_hash = metadata.get("package_hash") or self._hash_installed_tree(directory)
                record.source = metadata.get("source") or "installed"
                record.installed_at = _normalize_timestamp(metadata.get("installed_at")) or fallback_time
                record.updated_at = _normalize_timestamp(metadata.get("updated_at")) or record.installed_at
                record.installed_size_bytes = tree_size
            except Exception as exc:
                record.status = "error"
                record.error = str(exc)
                record.last_error_at = _utc_now()
                self._report_error(plugin_id, "discovery", exc)
                self.logger.exception("Failed to discover plugin %s", plugin_id)
            self._records[plugin_id] = record

    def _load_and_start(self, record: _PluginRecord) -> None:
        with self._lock:
            if record.started:
                return
            if not record.enabled:
                raise PluginError("Plugin is disabled")
            manifest = record.manifest
            if manifest is None:
                raise PluginError(record.error or "Plugin manifest is unavailable")
            record.generation += 1
            generation = record.generation
        module_path_text, _, setup_name = manifest["entrypoint"].partition(":")
        module_path = record.source_path.joinpath(*module_path_text.split("/"))
        module_prefix = f"_ltp_{record.plugin_id.replace('.', '_').replace('-', '_')}_{generation}_{uuid.uuid4().hex}"
        module_parts = module_path_text.removesuffix(".py").split("/")
        is_package = module_parts[-1] == "__init__"
        if is_package:
            module_parts = module_parts[:-1]
        module_name = ".".join([module_prefix, *module_parts])
        context = PluginContext(
            record.plugin_id,
            record.source_path,
            get_plugin_data_dir(record.plugin_id, self.data_dir),
            get_plugin_config_dir(record.plugin_id, self.config_dir),
            get_plugin_cache_dir(record.plugin_id, self.cache_dir),
            set(manifest["permissions"]),
            logging.LoggerAdapter(self._logger_for(record.plugin_id), {"plugin_id": record.plugin_id}),
            lambda event, callback: record.event_subscriptions.setdefault(event, []).append(callback),
        )
        for kind, descriptors in manifest["contributes"].items():
            for descriptor in descriptors:
                context.contribute(kind, descriptor)
        module: ModuleType | None = None
        instance: Any = None
        cleanup_needed = False
        try:
            self._create_module_namespace(module_prefix, record.source_path, module_parts[:-1])
            spec = importlib.util.spec_from_file_location(
                module_name,
                module_path,
                submodule_search_locations=[str(module_path.parent)] if is_package else None,
            )
            if spec is None or spec.loader is None:
                raise PluginError("Cannot create an import specification for the plugin")
            module = importlib.util.module_from_spec(spec)
            sys.modules[module_name] = module
            spec.loader.exec_module(module)
            self._remove_bytecode(record.source_path)
            setup = getattr(module, setup_name, None)
            if not callable(setup):
                raise PluginError(f"Plugin entrypoint callable does not exist: {setup_name}")
            instance = setup(context)
            cleanup_needed = instance is not None
            on_start = getattr(instance, "on_start", None) if instance is not None else None
            if on_start is not None:
                if not callable(on_start):
                    raise PluginError("Plugin on_start attribute must be callable")
                on_start(context)
            actions, contributions = context._snapshot()
            validate_contribution_set(contributions, set(actions))
            expected_route_prefix = f"/plugins/{record.plugin_id}"
            routes = {item["route"] for kind in ("pages", "resource_pages") for item in contributions.get(kind, [])}
            if any(
                route != expected_route_prefix and not route.startswith(f"{expected_route_prefix}/") for route in routes
            ):
                raise PluginError(f"Plugin routes must use the namespace {expected_route_prefix}")
            with self._lock:
                if not record.enabled:
                    raise PluginError("Plugin was disabled while starting")
                active_routes = {
                    item["route"]
                    for other in self._records.values()
                    if other is not record and other.started
                    for kind in ("pages", "resource_pages")
                    for item in other.contributions.get(kind, [])
                }
                conflicts = routes.intersection(active_routes)
                if conflicts:
                    raise PluginError(f"Plugin route is already registered: {sorted(conflicts)[0]}")
                record.module = module
                record.module_name = module_name
                record.context = context
                record.instance = instance
                record.actions = actions
                record.contributions = contributions
                record.started = True
                record.status = "started"
                record.error = None
            self._log(
                record.plugin_id,
                "INFO",
                f"Plugin started (version {manifest['version']}, actions={len(actions)})",
            )
        except Exception:
            if cleanup_needed and instance is not None:
                on_stop = getattr(instance, "on_stop", None)
                if callable(on_stop):
                    try:
                        on_stop(context)
                    except Exception:
                        self.logger.exception("Plugin %s cleanup after failed startup also failed", record.plugin_id)
            context._revoke()
            self._remove_bytecode(record.source_path)
            self._unload_module_namespace(module_name)
            with self._lock:
                record.module = None
                record.module_name = None
                record.context = None
                record.instance = None
                record.actions = {}
                record.event_subscriptions = {}
                record.contributions = {}
                record.started = False
                record.status = "error"
            raise

    def _stop_and_unload(self, record: _PluginRecord) -> None:
        with self._lock:
            instance = record.instance
            context = record.context
            module_name = record.module_name
            was_started = record.started
            if not was_started and record.module is None:
                record.status = "disabled" if not record.enabled else "installed"
                if not record.enabled:
                    record.error = None
                return
            record.started = False
        error: Exception | None = None
        if was_started and instance is not None:
            on_stop = getattr(instance, "on_stop", None)
            if on_stop is not None:
                if not callable(on_stop):
                    error = PluginError("Plugin on_stop attribute must be callable")
                else:
                    try:
                        on_stop(context)
                    except Exception as exc:
                        error = exc
        if context is not None:
            context._revoke()
        if module_name is not None:
            self._unload_module_namespace(module_name)
        with self._lock:
            record.module = None
            record.module_name = None
            record.context = None
            record.instance = None
            record.actions = {}
            record.event_subscriptions = {}
            record.contributions = {}
            record.status = "disabled" if not record.enabled else "installed"
            record.error = str(error) if error is not None else None
        if error is not None:
            self._log(record.plugin_id, "ERROR", f"Plugin on_stop failed: {_format_exception(error)}")
            raise error
        if was_started:
            self._log(record.plugin_id, "INFO", "Plugin stopped")

    def _log_buffer(self, plugin_id: str) -> _PluginLogBuffer:
        with self._lock:
            buffer = self._logs.get(plugin_id)
            if buffer is None:
                buffer = _PluginLogBuffer()
                self._logs[plugin_id] = buffer
            return buffer

    def _log(self, plugin_id: str, level: str, message: str) -> None:
        self._log_buffer(plugin_id).append(level, message)

    def _add_error_report(
        self,
        plugin_id: str,
        phase: str,
        message: str,
        traceback_text: str = "",
        *,
        exception_type: str | None = None,
        context: dict[str, Any] | None = None,
    ) -> None:
        entry = {
            "timestamp": _utc_now(),
            "phase": phase,
            "exception_type": exception_type or "",
            "message": (message or exception_type or "Plugin error")[:1000],
            "traceback": traceback_text[:8000],
            "context": {
                str(key): str(value)[:200]
                for key, value in (context or {}).items()
                if value is not None
            },
        }
        with self._lock:
            reports = self._error_reports.get(plugin_id)
            if reports is None:
                reports = deque(maxlen=MAX_PLUGIN_ERROR_REPORTS)
                self._error_reports[plugin_id] = reports
            reports.append(entry)

    def _report_error(self, plugin_id: str, phase: str, exc: BaseException, **context: Any) -> None:
        traceback_text = _format_exception(exc)
        message = str(exc) or type(exc).__name__
        self._add_error_report(
            plugin_id,
            phase,
            message,
            traceback_text,
            exception_type=type(exc).__name__,
            context=context,
        )
        self._log(plugin_id, "ERROR", f"[{phase}] {message}\n{traceback_text}")

    def _logger_for(self, plugin_id: str) -> logging.Logger:
        with self._lock:
            logger = self._plugin_loggers.get(plugin_id)
            if logger is not None:
                return logger
            safe_id = plugin_id.replace(".", "_").replace("-", "_")
            logger = logging.getLogger(f"{self._runtime_logger_prefix}.{safe_id}")
            logger.setLevel(logging.DEBUG)
            logger.propagate = True
            logger.addHandler(_PluginLogHandler(self._log_buffer(plugin_id)))
            self._plugin_loggers[plugin_id] = logger
            return logger

    @staticmethod
    def _read_plugin_settings(config_dir: Path) -> tuple[dict[str, Any] | None, str | None]:
        path = config_dir / "settings.json"
        if not path.exists():
            return {}, None
        try:
            if path.is_symlink() or not path.is_file():
                raise PluginValidationError("Plugin settings path is not a regular file")
            raw = path.read_bytes()
            if len(raw) > MAX_JSON_SIZE:
                raise PluginValidationError("Plugin settings exceed their size limit")
            parsed = json.loads(raw.decode("utf-8"))
            if not isinstance(parsed, dict):
                raise PluginValidationError("Plugin settings root must be an object")
            return json_copy(parsed, limit=MAX_JSON_SIZE, label="plugin settings"), None
        except Exception as exc:
            return None, str(exc)

    @staticmethod
    def _directory_stats(directory: Path, *, max_entries: int = 5000) -> dict[str, Any]:
        result: dict[str, Any] = {"bytes": 0, "files": 0, "truncated": False}
        if not directory.exists() or directory.is_symlink() or not directory.is_dir():
            return result
        stack = [directory]
        visited = 0
        while stack:
            current = stack.pop()
            try:
                with os.scandir(current) as entries:
                    for entry in entries:
                        if visited >= max_entries:
                            result["truncated"] = True
                            return result
                        visited += 1
                        try:
                            if entry.is_symlink():
                                continue
                            if entry.is_dir(follow_symlinks=False):
                                stack.append(Path(entry.path))
                            elif entry.is_file(follow_symlinks=False):
                                result["files"] += 1
                                result["bytes"] += entry.stat(follow_symlinks=False).st_size
                        except OSError:
                            continue
            except OSError:
                continue
        return result

    def _read_enabled_state(self) -> set[str]:
        if not self.state_path.exists():
            return set()
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict) or not isinstance(raw.get("enabled", []), list):
                raise PluginValidationError("Plugin state root is invalid")
            return {
                validate_identifier(item, "state plugin ID") for item in raw.get("enabled", []) if isinstance(item, str)
            }
        except Exception:
            self.logger.exception("Failed to read plugin state: %s", self.state_path)
            return set()

    def _write_state(self) -> None:
        with self._lock:
            self._write_state_locked()

    def _write_state_locked(self) -> None:
        enabled = sorted(record.plugin_id for record in self._records.values() if record.enabled)
        self._write_json(self.state_path, {"schema_version": 1, "enabled": enabled})

    @staticmethod
    def _write_json(path: Path, value: dict[str, Any]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
        try:
            with temporary.open("w", encoding="utf-8") as file:
                json.dump(value, file, ensure_ascii=False, indent=2, allow_nan=False)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, path)
        finally:
            with contextlib.suppress(OSError):
                temporary.unlink()

    @staticmethod
    def _read_install_metadata(directory: Path) -> dict[str, Any]:
        path = directory / INSTALL_METADATA
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return {}
        return raw if isinstance(raw, dict) else {}

    @staticmethod
    def _installed_tree_size(directory: Path) -> int:
        total_size = 0
        for path in directory.rglob("*"):
            relative_parts = path.relative_to(directory).parts
            if "__pycache__" in relative_parts or not path.is_file():
                continue
            if path.relative_to(directory).as_posix() == INSTALL_METADATA:
                continue
            with contextlib.suppress(OSError):
                total_size += path.stat().st_size
        return total_size

    @staticmethod
    def _validate_installed_tree(directory: Path) -> tuple[set[str], int]:
        files: set[str] = set()
        total_size = 0
        entry_count = 0
        for path in directory.rglob("*"):
            if "__pycache__" in path.relative_to(directory).parts:
                continue
            if path.is_symlink():
                raise PluginValidationError(f"Installed plugin contains a symlink: {path.name}")
            if path.is_dir():
                continue
            relative = path.relative_to(directory).as_posix()
            if relative == INSTALL_METADATA:
                continue
            entry_count += 1
            size = path.stat().st_size
            total_size += size
            if entry_count > MAX_ARCHIVE_ENTRIES:
                raise PluginValidationError("Installed plugin contains too many files")
            if len(relative) > MAX_PATH_LENGTH:
                raise PluginValidationError(f"Installed plugin path is too long: {relative}")
            if size > MAX_FILE_SIZE or total_size > MAX_ARCHIVE_SIZE:
                raise PluginValidationError(f"Installed plugin file limits exceeded: {relative}")
            if relative == "plugin.json" and size > MAX_MANIFEST_SIZE:
                raise PluginValidationError("Installed plugin manifest exceeds its size limit")
            suffix = path.suffix.lower()
            if relative != "plugin.json" and suffix != ".py" and suffix not in SAFE_IMAGE_SUFFIXES:
                raise PluginValidationError(f"Installed plugin contains unsupported file: {relative}")
            files.add(relative)
        return files, total_size

    @staticmethod
    def _remove_bytecode(directory: Path) -> None:
        for path in directory.rglob("__pycache__"):
            if path.is_dir():
                shutil.rmtree(path, ignore_errors=True)

    @staticmethod
    def _create_module_namespace(prefix: str, root: Path, parent_parts: list[str]) -> None:
        parts: list[str] = []
        for part in [prefix, *parent_parts]:
            parts.append(part)
            name = ".".join(parts)
            if name in sys.modules:
                continue
            module = ModuleType(name)
            relative_parts = parts[1:]
            module.__package__ = name
            module.__path__ = [str(root.joinpath(*relative_parts))]  # type: ignore[attr-defined]
            sys.modules[name] = module

    @staticmethod
    def _unload_module_namespace(module_name: str) -> None:
        prefix = module_name.partition(".")[0]
        for name in [name for name in sys.modules if name == prefix or name.startswith(f"{prefix}.")]:
            sys.modules.pop(name, None)

    @staticmethod
    def _hash_installed_tree(directory: Path) -> str:
        digest = hashlib.sha256()
        for path in sorted(directory.rglob("*")):
            if not path.is_file() or path.name == INSTALL_METADATA:
                continue
            digest.update(path.relative_to(directory).as_posix().encode())
            digest.update(b"\0")
            with path.open("rb") as file:
                while chunk := file.read(64 * 1024):
                    digest.update(chunk)
        return digest.hexdigest()

    def _require(self, plugin_id: str) -> _PluginRecord:
        record = self._records.get(plugin_id)
        if record is None:
            raise PluginError(f"Plugin is not installed: {plugin_id}")
        return record

    @staticmethod
    def _serialize(record: _PluginRecord) -> dict[str, Any]:
        state = "enabled" if record.enabled else "disabled"
        if record.status == "error":
            state = "error"
        return {
            "id": record.plugin_id,
            "enabled": record.enabled,
            "state": state,
            "status": record.status,
            "error": record.error,
            "manifest": json_copy(record.manifest, label="manifest") if record.manifest is not None else None,
            "contributions": json_copy(record.contributions, label="contributions"),
            "package_hash": record.package_hash,
            "source": record.source or str(record.source_path),
            "installed_at": record.installed_at,
            "updated_at": record.updated_at,
            "installed_size_bytes": record.installed_size_bytes,
            "last_error_at": record.last_error_at,
            "actions": sorted(record.actions) if record.started else [],
        }

    @staticmethod
    def _error_result(exc: Exception, plugin_id: str | None = None) -> dict[str, Any]:
        return {
            "id": plugin_id,
            "enabled": False,
            "state": "error",
            "status": "error",
            "error": str(exc),
            "manifest": None,
            "contributions": {},
            "package_hash": None,
            "source": None,
            "installed_at": None,
            "updated_at": None,
            "installed_size_bytes": 0,
            "last_error_at": None,
            "actions": [],
            "change": None,
            "previous_version": None,
            "permission_changes": {"added": [], "removed": []},
        }

    def _record_error(self, plugin_id: str, exc: Exception, phase: str = "lifecycle") -> dict[str, Any]:
        with self._lock:
            record = self._records.get(plugin_id)
            if record is None:
                return self._error_result(exc, plugin_id)
            record.error = str(exc)
            record.status = "error"
            record.last_error_at = _utc_now()
            self._report_error(plugin_id, phase, exc)
            return self._serialize(record)

    def _operation_error(
        self,
        plugin_id: str,
        exc: Exception,
        *,
        phase: str = "action",
        details: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            record = self._records.get(plugin_id)
            if record is None:
                return self._error_result(exc, plugin_id)
            record.last_error_at = _utc_now()
            result = self._serialize(record)
            self._report_error(plugin_id, phase, exc, **(details or {}))
        result["state"] = "error"
        result["status"] = "error"
        result["error"] = str(exc)
        return result
