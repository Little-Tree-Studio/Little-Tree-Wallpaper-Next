from __future__ import annotations

import copy
import json
import os
import re
import threading
import time
import uuid
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests
from loguru import logger

ANNOUNCEMENT_CACHE_TTL_SECONDS = 300
MAX_ANNOUNCEMENT_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_ANNOUNCEMENT_CONTENT_CHARS = 20_000
MAX_DISMISSALS = 500
CORE_ANNOUNCEMENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
DISMISSAL_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$")
LANGUAGE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
PRIORITIES = ("low", "normal", "high")


class AnnouncementServiceError(RuntimeError):
    """Raised when a dismissal request or announcement operation is invalid."""


def _iso_now(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _parse_datetime(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text or len(text) > 64:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _normalize_language(value: Any) -> str:
    text = str(value or "zh-CN").strip().lower().replace("_", "-")
    primary = text.split("-", 1)[0]
    return primary if LANGUAGE_ID_PATTERN.fullmatch(primary) else "zh"


def _safe_http_url(value: Any, *, max_length: int = 500) -> str | None:
    if not isinstance(value, str):
        return None
    url = value.strip()
    if (
        not url
        or len(url) > max_length
        or "\\" in url
        or any(character.isspace() or ord(character) < 32 for character in url)
    ):
        return None
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
        return None
    return url


def _priority(value: Any) -> str:
    return value if value in PRIORITIES else "normal"


def _sort_key(item: dict[str, Any]) -> tuple[int, float, str]:
    ranks = {"high": 0, "normal": 1, "low": 2}
    published = _parse_datetime(item.get("publish_date"))
    timestamp = published.timestamp() if published else 0.0
    return (ranks.get(str(item.get("priority")), 1), -timestamp, str(item.get("id") or ""))


class AnnouncementService:
    """Fetch repository announcements, merge plugin providers, and persist dismissals."""

    def __init__(
        self,
        state_path: Path,
        *,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.state_path = Path(state_path)
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._lock = threading.RLock()
        self._cache_lock = threading.RLock()
        self._repository_cache: dict[tuple[str, str, tuple[str, ...]], tuple[float, str, list[dict[str, Any]]]] = {}
        self._ensure_state()

    def _now(self) -> datetime:
        current = self._clock()
        if current.tzinfo is None:
            current = current.replace(tzinfo=timezone.utc)
        return current.astimezone(timezone.utc)

    def _ensure_state(self) -> None:
        with self._lock:
            if not self.state_path.exists():
                self._write_state({"schema_version": 1, "dismissals": {}})

    def _read_state(self) -> dict[str, Any]:
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"schema_version": 1, "dismissals": {}}
        if not isinstance(raw, dict) or not isinstance(raw.get("dismissals"), dict):
            return {"schema_version": 1, "dismissals": {}}
        dismissals: dict[str, Any] = {}
        for key, value in raw["dismissals"].items():
            if isinstance(key, str) and isinstance(value, dict):
                dismissals[key] = dict(value)
        return {"schema_version": 1, "dismissals": dismissals}

    def _write_state(self, state: dict[str, Any]) -> None:
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.state_path.with_name(f".{self.state_path.name}.{uuid.uuid4().hex}.tmp")
        try:
            with temporary.open("w", encoding="utf-8") as file:
                json.dump(state, file, ensure_ascii=False, indent=2)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, self.state_path)
        finally:
            temporary.unlink(missing_ok=True)

    def _prune_dismissals(self, state: dict[str, Any], now: datetime) -> bool:
        dismissals = state.setdefault("dismissals", {})
        changed = False
        for announcement_id, record in list(dismissals.items()):
            if not isinstance(record, dict):
                dismissals.pop(announcement_id, None)
                changed = True
                continue
            until = record.get("until")
            if until is None:
                continue
            parsed = _parse_datetime(until)
            if parsed is None or parsed <= now:
                dismissals.pop(announcement_id, None)
                changed = True
        if len(dismissals) > MAX_DISMISSALS:
            ordered = sorted(
                dismissals.items(),
                key=lambda item: str(item[1].get("dismissed_at") or ""),
            )
            for announcement_id, _ in ordered[: len(dismissals) - MAX_DISMISSALS]:
                dismissals.pop(announcement_id, None)
                changed = True
        return changed

    def _get_text(self, url: str) -> str:
        response = requests.get(
            url,
            headers={"User-Agent": "LittleTreeWallpaperNext/2.0"},
            timeout=(5, 15),
        )
        response.raise_for_status()
        content = response.content
        if not isinstance(content, (bytes, bytearray)):
            content = str(getattr(response, "text", "") or "").encode("utf-8")
        if len(content) > MAX_ANNOUNCEMENT_RESPONSE_BYTES:
            raise AnnouncementServiceError("公告响应内容过大")
        return bytes(content).decode("utf-8-sig")

    def _get_json(self, url: str) -> Any:
        text = self._get_text(url)
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise AnnouncementServiceError("公告响应不是有效 JSON") from exc

    def _fetch_repository(
        self,
        base_url: str,
        language: str,
        channels: list[str],
        now: datetime,
    ) -> tuple[str, list[dict[str, Any]], list[str]]:
        base = base_url.rstrip("/") + "/"
        warnings: list[str] = []
        language_index = self._get_json(f"{base}core/announcement/lang/index.json")
        available: list[str] = []
        if isinstance(language_index, list):
            for item in language_index:
                if isinstance(item, dict):
                    language_id = item.get("id")
                    if isinstance(language_id, str) and LANGUAGE_ID_PATTERN.fullmatch(language_id):
                        available.append(language_id)
        requested = _normalize_language(language)
        if requested in available:
            selected = requested
        elif "zh" in available:
            selected = "zh"
        elif "en" in available:
            selected = "en"
        elif available:
            selected = available[0]
        else:
            return requested, [], ["公告语言索引为空"]

        entries = self._get_json(f"{base}core/announcement/lang/{selected}/index.json")
        if not isinstance(entries, list):
            raise AnnouncementServiceError("公告索引格式无效")

        active: list[dict[str, Any]] = []
        channel_set = set(channels)
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            announcement_id = entry.get("id")
            if (
                not isinstance(announcement_id, str)
                or CORE_ANNOUNCEMENT_ID_PATTERN.fullmatch(announcement_id) is None
            ):
                continue
            title = entry.get("title")
            if not isinstance(title, str) or not title.strip() or len(title) > 200:
                continue
            published = _parse_datetime(entry.get("publish_date"))
            expires = _parse_datetime(entry.get("expiry_date"))
            if published is None or expires is None:
                warnings.append(f"公告 {announcement_id} 的时间字段无效")
                continue
            if now < published or now >= expires:
                continue
            raw_channels = entry.get("channel")
            if not isinstance(raw_channels, list) or not raw_channels:
                warnings.append(f"公告 {announcement_id} 缺少 channel")
                continue
            entry_channels = [item for item in raw_channels if isinstance(item, str) and item]
            if not channel_set.intersection(entry_channels):
                continue

            content = ""
            try:
                content = self._get_text(
                    f"{base}core/announcement/lang/{selected}/content/{announcement_id}.md"
                )
            except Exception as exc:
                warnings.append(f"公告 {announcement_id} 正文加载失败：{exc}")
            item: dict[str, Any] = {
                "id": announcement_id,
                "title": title.strip(),
                "content_markdown": content[:MAX_ANNOUNCEMENT_CONTENT_CHARS],
                "publish_date": str(entry.get("publish_date") or ""),
                "expiry_date": str(entry.get("expiry_date") or ""),
                "priority": _priority(entry.get("priority")),
                "action_url": _safe_http_url(entry.get("action_url")),
                "action_text": None,
                "channel": entry_channels,
                "source": "repository",
                "plugin_id": None,
                "plugin_name": None,
            }
            action_text = entry.get("action_text")
            if item["action_url"] and isinstance(action_text, str) and action_text.strip():
                item["action_text"] = action_text.strip()[:40]
            active.append(item)
        return selected, active, warnings

    def _get_repository(
        self,
        base_url: str,
        language: str,
        channels: list[str],
        now: datetime,
        *,
        force_refresh: bool,
    ) -> tuple[str, list[dict[str, Any]], list[str]]:
        cache_key = (base_url.rstrip("/"), _normalize_language(language), tuple(channels))
        with self._cache_lock:
            cached = self._repository_cache.get(cache_key)
            if not force_refresh and cached is not None and time.monotonic() - cached[0] < ANNOUNCEMENT_CACHE_TTL_SECONDS:
                return cached[1], copy.deepcopy(cached[2]), []
        selected, entries, warnings = self._fetch_repository(base_url, language, channels, now)
        with self._cache_lock:
            self._repository_cache[cache_key] = (time.monotonic(), selected, copy.deepcopy(entries))
        return selected, entries, warnings

    def _fetch_plugin_announcements(
        self,
        plugin_manager: Any,
        *,
        language: str,
        channels: list[str],
        now: datetime,
    ) -> tuple[list[dict[str, Any]], list[str]]:
        if plugin_manager is None:
            return [], []
        try:
            listed = plugin_manager.list_plugins()
        except Exception as exc:
            return [], [f"插件列表读取失败：{exc}"]
        announcements: list[dict[str, Any]] = []
        warnings: list[str] = []
        channel_set = set(channels)
        now_iso = _iso_now(now)
        for plugin in listed.get("plugins", []):
            if not isinstance(plugin, dict):
                continue
            if not plugin.get("enabled") or plugin.get("status") != "started" or plugin.get("error"):
                continue
            plugin_id = plugin.get("id")
            if not isinstance(plugin_id, str):
                continue
            manifest = plugin.get("manifest") if isinstance(plugin.get("manifest"), dict) else {}
            metadata = manifest.get("metadata") if isinstance(manifest.get("metadata"), dict) else {}
            plugin_name = str(metadata.get("name") or plugin_id)
            contributions = manifest.get("contributes") if isinstance(manifest.get("contributes"), dict) else {}
            providers = contributions.get("announcements")
            if not isinstance(providers, list):
                continue
            for provider in providers:
                if not isinstance(provider, dict):
                    continue
                action = provider.get("action")
                if not isinstance(action, str) or not action:
                    continue
                try:
                    operation = plugin_manager.invoke(
                        plugin_id,
                        action,
                        {"language": language, "channels": list(channels), "now": now_iso},
                    )
                except Exception as exc:
                    warnings.append(f"插件 {plugin_id} 公告接口调用失败：{exc}")
                    continue
                if not isinstance(operation, dict) or operation.get("error") or operation.get("status") == "error":
                    error = operation.get("error") if isinstance(operation, dict) else operation
                    warnings.append(f"插件 {plugin_id} 公告接口返回错误：{error}")
                    continue
                payload = operation.get("result")
                if isinstance(payload, dict) and "announcements" in payload:
                    payload = payload.get("announcements")
                if not isinstance(payload, list):
                    continue
                for raw in payload[:20]:
                    normalized = self._normalize_plugin_announcement(
                        raw,
                        plugin_id=plugin_id,
                        plugin_name=plugin_name,
                        channels=channel_set,
                        now=now,
                    )
                    if normalized is not None:
                        announcements.append(normalized)
        return announcements, warnings

    def _normalize_plugin_announcement(
        self,
        raw: Any,
        *,
        plugin_id: str,
        plugin_name: str,
        channels: set[str],
        now: datetime,
    ) -> dict[str, Any] | None:
        if not isinstance(raw, dict):
            return None
        raw_id = raw.get("id")
        if (
            not isinstance(raw_id, str)
            or CORE_ANNOUNCEMENT_ID_PATTERN.fullmatch(raw_id) is None
        ):
            return None
        title = raw.get("title")
        if not isinstance(title, str) or not title.strip() or len(title) > 200:
            return None
        publish_text = raw.get("publish_date")
        published: datetime | None = None
        if publish_text is not None:
            published = _parse_datetime(publish_text)
            if published is None:
                return None
            if published > now:
                return None
        expiry_text = raw.get("expiry_date")
        expires: datetime | None = None
        if expiry_text is not None:
            expires = _parse_datetime(expiry_text)
            if expires is None or expires <= now:
                return None
        if published is not None and expires is not None and expires <= published:
            return None
        raw_channels = raw.get("channel")
        if raw_channels is not None:
            if not isinstance(raw_channels, list) or not raw_channels:
                return None
            entry_channels = [item for item in raw_channels if isinstance(item, str) and item]
            if not channels.intersection(entry_channels):
                return None
        else:
            entry_channels = []
        content = raw.get("content_markdown", "")
        if not isinstance(content, str):
            return None
        action_url = _safe_http_url(raw.get("action_url"))
        action_text = raw.get("action_text")
        return {
            "id": f"plugin:{plugin_id}:{raw_id}",
            "title": title.strip(),
            "content_markdown": content[:MAX_ANNOUNCEMENT_CONTENT_CHARS],
            "publish_date": str(publish_text) if publish_text is not None else "",
            "expiry_date": str(expiry_text) if expiry_text is not None else "",
            "priority": _priority(raw.get("priority")),
            "action_url": action_url,
            "action_text": action_text.strip()[:40] if action_url and isinstance(action_text, str) and action_text.strip() else None,
            "channel": entry_channels,
            "source": "plugin",
            "plugin_id": plugin_id,
            "plugin_name": plugin_name,
        }

    def _apply_dismissals(
        self,
        announcements: list[dict[str, Any]],
        *,
        include_dismissed: bool,
        now: datetime,
    ) -> tuple[list[dict[str, Any]], int]:
        with self._lock:
            state = self._read_state()
            if self._prune_dismissals(state, now):
                self._write_state(state)
            dismissals = state["dismissals"]
            visible: list[dict[str, Any]] = []
            dismissed_count = 0
            for announcement in announcements:
                item = copy.deepcopy(announcement)
                record = dismissals.get(str(item.get("id") or ""))
                dismissed = False
                dismissed_until: str | None = None
                if isinstance(record, dict):
                    until = record.get("until")
                    if until is None:
                        dismissed = True
                    else:
                        parsed_until = _parse_datetime(until)
                        if parsed_until is not None and parsed_until > now:
                            dismissed = True
                            dismissed_until = str(until)
                item["dismissed"] = dismissed
                item["dismissed_until"] = dismissed_until
                if dismissed:
                    dismissed_count += 1
                    if not include_dismissed:
                        continue
                visible.append(item)
            return visible, dismissed_count

    def get_announcements(
        self,
        *,
        base_url: str,
        language: str,
        channels: list[str],
        plugin_manager: Any = None,
        include_dismissed: bool = False,
        force_refresh: bool = False,
    ) -> dict[str, Any]:
        now = self._now()
        channel_list = [str(item) for item in channels if isinstance(item, str) and item]
        selected_language = _normalize_language(language)
        warnings: list[str] = []
        repository: list[dict[str, Any]] = []
        try:
            selected_language, repository, repository_warnings = self._get_repository(
                base_url,
                language,
                channel_list,
                now,
                force_refresh=force_refresh,
            )
            warnings.extend(repository_warnings)
        except Exception as exc:
            warnings.append(f"资源仓库公告加载失败：{exc}")
            logger.warning("Repository announcements unavailable: {}", exc)
        plugin_announcements, plugin_warnings = self._fetch_plugin_announcements(
            plugin_manager,
            language=selected_language,
            channels=channel_list,
            now=now,
        )
        warnings.extend(plugin_warnings)
        merged = sorted([*repository, *plugin_announcements], key=_sort_key)
        visible, dismissed_count = self._apply_dismissals(
            merged,
            include_dismissed=include_dismissed,
            now=now,
        )
        return {
            "state": "ok",
            "status": "ok",
            "error": None,
            "warnings": warnings[:20],
            "language": selected_language,
            "channels": channel_list,
            "checked_at": _iso_now(now),
            "dismissed_count": dismissed_count,
            "announcements": visible,
        }

    def dismiss_announcement(self, announcement_id: str, until: str | None = None) -> dict[str, Any]:
        if (
            not isinstance(announcement_id, str)
            or DISMISSAL_ID_PATTERN.fullmatch(announcement_id.strip()) is None
        ):
            raise AnnouncementServiceError("公告 ID 无效")
        checked_id = announcement_id.strip()
        now = self._now()
        until_iso: str | None = None
        if until is not None and str(until).strip():
            parsed = _parse_datetime(until)
            if parsed is None:
                raise AnnouncementServiceError("不再提醒的截止时间格式无效")
            if parsed <= now:
                raise AnnouncementServiceError("不再提醒的截止时间必须晚于当前时间")
            until_iso = _iso_now(parsed)
        with self._lock:
            state = self._read_state()
            self._prune_dismissals(state, now)
            state.setdefault("dismissals", {})[checked_id] = {
                "dismissed_at": _iso_now(now),
                "until": until_iso,
            }
            self._prune_dismissals(state, now)
            self._write_state(state)
        return {
            "state": "ok",
            "status": "ok",
            "error": None,
            "announcement_id": checked_id,
            "until": until_iso,
        }
