"""Per-virtual-desktop wallpapers for Windows.

Windows has no public API for assigning a wallpaper to an individual virtual
desktop. This service follows the approach used by the Windows 10 Virtual
Desktop Enhancer: keep a mapping of desktop number -> wallpaper plan, detect
when the user switches desktops, and apply the matching plan.

Desktop detection is delegated to VirtualDesktopAccessor.dll, which wraps the
undocumented Explorer COM interfaces (the same dependency used by the
AutoHotkey project). The DLL is vendored under ``backend/vendor`` and is only
loaded on Windows. Missing or incompatible DLLs disable the feature gracefully
instead of affecting the rest of the application.
"""

from __future__ import annotations

import copy
import ctypes
import json
import os
import sys
import threading
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from loguru import logger

_VALID_TARGETS = frozenset({"global", "virtual", "independent"})
_VALID_POSITIONS = frozenset({"center", "tile", "stretch", "fit", "fill", "span"})
_POLL_INTERVAL_SECONDS = 0.75
_MAX_DESKTOP_INDEX = 99


def _windows_build() -> int:
    try:
        return int(sys.getwindowsversion().build)
    except Exception:
        return 0


def _vendor_dir() -> Path:
    return Path(__file__).resolve().parent.parent / "vendor"


def _windows_ubr() -> int:
    """Return the Windows update build revision, or -1 when unavailable."""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") as key:
            value, _ = winreg.QueryValueEx(key, "UBR")
            return int(value)
    except Exception:
        return -1


class VirtualDesktopAccessor:
    """Small ctypes wrapper around ``VirtualDesktopAccessor.dll``.

    The DLL is loaded lazily. Every export returns ``-1`` on failure; this
    wrapper converts that to ``None`` so callers can degrade cleanly.
    """

    def __init__(self, dll_path: Path | None = None) -> None:
        self._lib: Any | None = None
        self._dll_path: Path | None = None
        self.error = ""
        self._load(dll_path)

    @property
    def available(self) -> bool:
        return self._lib is not None

    @property
    def path(self) -> Path | None:
        return self._dll_path

    def _candidates(self, explicit: Path | None) -> list[Path]:
        if explicit is not None:
            return [explicit]
        override = os.environ.get("LTW_VIRTUAL_DESKTOP_DLL", "").strip()
        if override:
            return [Path(override)]
        vendor = _vendor_dir()
        build = _windows_build()
        ubr = _windows_ubr()
        # The upstream 24H2 interface changed in 26100.2605. Loading a binary
        # built for a different vtable layout can corrupt Explorer, so only
        # load it for the releases documented by the upstream project.
        if build > 26100 or (build == 26100 and ubr >= 2605):
            return [vendor / "VirtualDesktopAccessor.dll"]
        if 22621 <= build <= 26099:
            return [vendor / "VirtualDesktopAccessor-win11-23h2.dll"]
        if 0 < build < 22000:
            return [vendor / "VirtualDesktopAccessor-win10.dll"]
        # Windows 11 21H2 (22000) and unpatched 26100 have no safe binary.
        return []

    def _load(self, explicit: Path | None) -> None:
        if os.name != "nt":
            self.error = "虚拟桌面壁纸仅支持 Windows"
            return
        errors: list[str] = []
        for candidate in self._candidates(explicit):
            try:
                lib = ctypes.WinDLL(str(candidate))
                current_fn = lib.GetCurrentDesktopNumber
                count_fn = lib.GetDesktopCount
                current_fn.restype = ctypes.c_int
                count_fn.restype = ctypes.c_int
            except Exception as exc:  # noqa: BLE001 - DLL loading is best-effort
                errors.append(f"{candidate.name}: {exc}")
                continue

            if hasattr(lib, "GetDesktopName"):
                try:
                    lib.GetDesktopName.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t]
                    lib.GetDesktopName.restype = ctypes.c_int
                except Exception:
                    pass

            self._lib = lib
            self._dll_path = candidate
            self.error = ""
            logger.info("Virtual desktop accessor loaded from {}", candidate)
            return
        build = _windows_build()
        ubr = _windows_ubr()
        if not self._candidates(explicit):
            suffix = f".{ubr}" if ubr >= 0 else ""
            self.error = f"当前 Windows 版本（build {build}{suffix}）暂不支持虚拟桌面壁纸"
        else:
            self.error = "无法加载虚拟桌面组件：" + ("; ".join(errors) if errors else "文件缺失")
        logger.warning(self.error)

    def current_desktop(self) -> int | None:
        if self._lib is None:
            return None
        try:
            value = int(self._lib.GetCurrentDesktopNumber())
        except Exception as exc:
            logger.debug("GetCurrentDesktopNumber failed: {}", exc)
            return None
        return value if value >= 0 else None

    def desktop_count(self) -> int | None:
        if self._lib is None:
            return None
        try:
            value = int(self._lib.GetDesktopCount())
        except Exception as exc:
            logger.debug("GetDesktopCount failed: {}", exc)
            return None
        return value if value >= 0 else None

    def desktop_name(self, index: int) -> str:
        if self._lib is None or not hasattr(self._lib, "GetDesktopName"):
            return ""
        buffer = (ctypes.c_ubyte * 512)()
        try:
            result = int(self._lib.GetDesktopName(int(index), buffer, len(buffer)))
        except Exception:
            return ""
        if result < 0:
            return ""
        raw = bytes(buffer).split(b"\x00", 1)[0]
        try:
            return raw.decode("utf-8", "replace").strip()
        except Exception:
            return ""


class VirtualDesktopWallpaperService:
    """Persist per-desktop plans and apply them when the desktop changes."""

    def __init__(
        self,
        path: Path,
        apply_plan: Callable[[str, str, dict[str, str]], bool],
        *,
        can_apply: Callable[[], bool] | None = None,
        accessor: VirtualDesktopAccessor | None = None,
    ) -> None:
        self.path = path
        self._apply_plan = apply_plan
        self._can_apply = can_apply or (lambda: True)
        self._accessor = accessor or VirtualDesktopAccessor()
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_desktop: int | None = None
        self._state = self._load()

    # --- persistence -----------------------------------------------------

    @staticmethod
    def _default_state() -> dict[str, Any]:
        return {"enabled": False, "plans": {}}

    def _load(self) -> dict[str, Any]:
        state = self._default_state()
        try:
            if self.path.is_file():
                loaded = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    state["enabled"] = bool(loaded.get("enabled", False))
                    plans = loaded.get("plans")
                    if isinstance(plans, dict):
                        for key, value in plans.items():
                            normalized = self._normalize_plan(value, strict=False)
                            if normalized is not None:
                                state["plans"][str(key)] = normalized
        except Exception as exc:  # noqa: BLE001 - corrupt config must not break startup
            logger.warning("Failed to load virtual desktop wallpaper config: {}", exc)
        return state

    def _persist_locked(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_name(self.path.name + ".tmp")
        with open(temp, "w", encoding="utf-8") as handle:
            json.dump(self._state, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, self.path)

    def _normalize_plan(self, raw: Any, *, strict: bool = True) -> dict[str, Any] | None:
        if not isinstance(raw, dict):
            if strict:
                raise ValueError("虚拟桌面壁纸配置格式无效")
            return None
        target = str(raw.get("target") or "global")
        position = str(raw.get("position") or "fill")
        if target not in _VALID_TARGETS:
            if strict:
                raise ValueError(f"未知的壁纸应用范围: {target}")
            return None
        if position not in _VALID_POSITIONS:
            if strict:
                raise ValueError(f"未知的填充方式: {position}")
            return None
        raw_paths = raw.get("paths")
        if not isinstance(raw_paths, dict):
            if strict:
                raise ValueError("虚拟桌面壁纸缺少图片路径")
            return None
        paths: dict[str, str] = {}
        for key, value in raw_paths.items():
            path = str(value or "").strip()
            if not path:
                continue
            absolute = os.path.abspath(os.path.expanduser(path))
            if strict and not os.path.isfile(absolute):
                raise FileNotFoundError(absolute)
            paths[str(key)] = absolute
        if not paths:
            if strict:
                raise ValueError("虚拟桌面壁纸缺少图片路径")
            return None
        return {
            "target": target,
            "position": position,
            "paths": paths,
            "title": str(raw.get("title") or "").strip()[:200],
        }

    # --- public state -----------------------------------------------------

    def describe(self) -> dict[str, Any]:
        with self._lock:
            enabled = bool(self._state["enabled"])
            plans = copy.deepcopy(self._state["plans"])
        count = self._accessor.desktop_count()
        current = self._accessor.current_desktop()
        available = self._accessor.available and count is not None and current is not None
        error = self._accessor.error
        if self._accessor.available and not available:
            error = error or "无法读取当前虚拟桌面，请确认系统版本受支持"
        max_plan = max((int(key) for key in plans if str(key).isdigit()), default=-1)
        total = max(int(count or 0), max_plan + 1, 1)
        desktops: list[dict[str, Any]] = []
        for index in range(total):
            plan = plans.get(str(index))
            paths = plan.get("paths", {}) if plan else {}
            desktops.append(
                {
                    "index": index,
                    "name": self._accessor.desktop_name(index) if available else "",
                    "configured": bool(plan),
                    "title": plan.get("title", "") if plan else "",
                    "target": plan.get("target", "") if plan else "",
                    "position": plan.get("position", "") if plan else "",
                    "path": next(iter(paths.values()), "") if paths else "",
                }
            )
        return {
            "available": available,
            "error": error,
            "enabled": enabled,
            "monitoring": bool(self._thread and self._thread.is_alive()),
            "current": current,
            "count": int(count or 0),
            "configured_count": sum(1 for item in desktops if item["configured"]),
            "desktops": desktops,
        }

    def referenced_paths(self) -> set[str]:
        with self._lock:
            plans = copy.deepcopy(self._state["plans"])
        return {
            str(path)
            for plan in plans.values()
            for path in (plan.get("paths") or {}).values()
            if path
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._state)

    def restore(self, snapshot: dict[str, Any]) -> None:
        state = self._default_state()
        if isinstance(snapshot, dict):
            state["enabled"] = bool(snapshot.get("enabled", False))
            plans = snapshot.get("plans")
            if isinstance(plans, dict):
                state["plans"] = copy.deepcopy(plans)
        with self._lock:
            self._state = state
            self._persist_locked()

    def rebase_paths(self, mapping: Mapping[str, str]) -> None:
        """Rewrite plan paths after the download directory moves."""
        if not mapping:
            return
        changed = False
        with self._lock:
            for plan in self._state["plans"].values():
                paths = plan.get("paths")
                if not isinstance(paths, dict):
                    continue
                for key, value in list(paths.items()):
                    replacement = mapping.get(os.path.normcase(os.path.abspath(str(value))))
                    if replacement:
                        paths[key] = replacement
                        changed = True
            if changed:
                self._persist_locked()

    # --- mutations --------------------------------------------------------

    def save_plans(self, plans: Any, mode: str = "merge") -> dict[str, Any]:
        if not isinstance(plans, dict):
            raise ValueError("虚拟桌面壁纸配置格式无效")
        if mode not in {"merge", "replace"}:
            raise ValueError("无效的保存模式")
        normalized: dict[str, dict[str, Any]] = {}
        for key, raw in plans.items():
            try:
                index = int(key)
            except (TypeError, ValueError) as exc:
                raise ValueError("虚拟桌面编号无效") from exc
            if index < 0 or index > _MAX_DESKTOP_INDEX:
                raise ValueError("虚拟桌面编号超出范围")
            plan = self._normalize_plan(raw, strict=True)
            if plan is not None:
                normalized[str(index)] = plan
        with self._lock:
            if mode == "replace":
                self._state["plans"] = {}
            self._state["plans"].update(normalized)
            if normalized and not self._state["enabled"]:
                self._state["enabled"] = True
            self._persist_locked()
            enabled = bool(self._state["enabled"])

        if enabled:
            self.start()
        current = self._accessor.current_desktop()
        if current is not None and str(current) in normalized:
            self._last_desktop = current
            self._apply_for(current)
        return self.describe()

    def remove_plan(self, index: int) -> dict[str, Any]:
        key = str(int(index))
        with self._lock:
            self._state["plans"].pop(key, None)
            self._persist_locked()
        return self.describe()

    def set_enabled(self, enabled: bool) -> dict[str, Any]:
        with self._lock:
            self._state["enabled"] = bool(enabled)
            self._persist_locked()
        if enabled:
            self._last_desktop = None
            self.start()
            self.poll_once()
        return self.describe()

    # --- runtime ----------------------------------------------------------

    def start(self) -> None:
        if not self._accessor.available:
            return
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._run,
            name="virtual-desktop-wallpaper",
            daemon=True,
        )
        self._thread.start()
        logger.info("Virtual desktop wallpaper monitor started")

    def shutdown(self) -> None:
        self._stop.set()
        thread = self._thread
        if thread and thread.is_alive():
            thread.join(timeout=3)
        self._thread = None
        logger.info("Virtual desktop wallpaper monitor stopped")

    def poll_once(self) -> bool:
        with self._lock:
            if not self._state["enabled"]:
                return False
        current = self._accessor.current_desktop()
        if current is None:
            return False
        previous = self._last_desktop
        if previous is None:
            self._last_desktop = current
            return self._apply_for(current)
        if current == previous:
            return False
        self._last_desktop = current
        return self._apply_for(current)

    def _run(self) -> None:
        while not self._stop.wait(_POLL_INTERVAL_SECONDS):
            try:
                self.poll_once()
            except Exception as exc:  # noqa: BLE001 - keep the monitor alive
                logger.warning("Virtual desktop wallpaper monitor failed: {}", exc)

    def _apply_for(self, index: int) -> bool:
        with self._lock:
            plan = copy.deepcopy(self._state["plans"].get(str(index)))
        if not plan:
            return False
        paths = plan.get("paths")
        if not isinstance(paths, dict) or not paths:
            return False
        try:
            if not self._can_apply():
                logger.debug("Skipping virtual desktop wallpaper while dynamic wallpaper is active")
                return False
            applied = bool(self._apply_plan(plan["target"], plan["position"], dict(paths)))
            if applied:
                logger.info("Applied wallpaper for virtual desktop {}", index + 1)
            return applied
        except Exception as exc:  # noqa: BLE001 - one bad plan must not kill the monitor
            logger.warning("Failed to apply wallpaper for virtual desktop {}: {}", index + 1, exc)
            return False
