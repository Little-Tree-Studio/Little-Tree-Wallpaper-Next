"""Windows multi-monitor wallpaper control through ``IDesktopWallpaper``.

Windows exposes the shell's wallpaper manager as a COM object. Unlike
``SystemParametersInfoW`` it can assign a separate image to every monitor and
controls the fill position (fill, fit, stretch, tile, center, span) for the
whole desktop. This module wraps the interface with ``ctypes`` so the backend
does not need an extra COM dependency.

The interface is only available on Windows 8 and newer; callers should treat
any failure as "advanced layout unsupported" and fall back to the generic
``set_wallpaper`` implementation.
"""

from __future__ import annotations

import contextlib
import ctypes
import os
from ctypes import POINTER, WINFUNCTYPE, Structure, byref, c_int, c_long, c_uint, c_void_p, c_wchar_p, wintypes
from typing import Any

from loguru import logger

# CLSID_DesktopWallpaper / IID_IDesktopWallpaper (shobjidl_core.h).
_CLSID_DESKTOP_WALLPAPER = "{C2CF3110-460E-4FC1-B9D0-8A1C0C9CC4BD}"
_IID_IDESKTOP_WALLPAPER = "{B92B56A9-8B55-4E14-9A89-0199BBB6F93B}"

_CLSCTX_ALL = 0x17
_COINIT_APARTMENTTHREADED = 0x2
_RPC_E_CHANGED_MODE = 0x80010106
_S_FALSE = 1

# DESKTOP_WALLPAPER_POSITION values from shobjidl_core.h.
_POSITION_CODES: dict[str, int] = {
    "center": 0,
    "tile": 1,
    "stretch": 2,
    "fit": 3,
    "fill": 4,
    "span": 5,
}
_POSITION_IDS = {code: position_id for position_id, code in _POSITION_CODES.items()}

POSITION_DEFINITIONS: list[dict[str, str]] = [
    {
        "id": "fill",
        "label": "填充",
        "description": "裁剪图片边缘，让画面铺满整块屏幕",
    },
    {
        "id": "fit",
        "label": "适应",
        "description": "完整显示图片，多出的区域用纯色补齐",
    },
    {
        "id": "stretch",
        "label": "拉伸",
        "description": "拉伸图片匹配屏幕比例，可能会变形",
    },
    {
        "id": "tile",
        "label": "平铺",
        "description": "按原始尺寸重复排列铺满桌面",
    },
    {
        "id": "center",
        "label": "居中",
        "description": "按原始尺寸放在屏幕中央",
    },
    {
        "id": "span",
        "label": "跨区",
        "description": "让一张图片横跨所有显示器",
    },
]

TARGETS = frozenset({"global", "virtual", "independent"})


class _GUID(Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    def __init__(self, text: str) -> None:
        super().__init__()
        ctypes.oledll.ole32.CLSIDFromString(text, byref(self))


class _RECT(Structure):
    _fields_ = [
        ("left", wintypes.LONG),
        ("top", wintypes.LONG),
        ("right", wintypes.LONG),
        ("bottom", wintypes.LONG),
    ]


def _hresult_failed(hr: int) -> bool:
    return (hr & 0xFFFFFFFF) >= 0x80000000


def _hresult_text(hr: int) -> str:
    return f"HRESULT 0x{hr & 0xFFFFFFFF:08X}"


def _physical_monitor_rects() -> list[dict[str, Any]]:
    """Return monitor rectangles in physical pixels with primary flags.

    ``IDesktopWallpaper`` reports physical coordinates. A DPI-unaware process
    would see logical coordinates instead, so temporarily opt this thread into
    per-monitor DPI awareness while enumerating. Restoring the previous context
    keeps the rest of the backend unaffected.
    """
    if os.name != "nt":
        return []
    try:
        import win32api
    except Exception as exc:  # pragma: no cover - Windows only
        logger.debug("win32api unavailable while enumerating monitors: {}", exc)
        return []

    previous = None
    try:
        setter = ctypes.windll.user32.SetThreadDpiAwarenessContext
        setter.argtypes = [c_void_p]
        setter.restype = c_void_p
        previous = setter(c_void_p(-4))  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    except Exception as exc:  # pragma: no cover - older Windows
        logger.debug("SetThreadDpiAwarenessContext failed: {}", exc)

    try:
        result: list[dict[str, Any]] = []
        for handle, _dc, _rect in win32api.EnumDisplayMonitors():
            try:
                info = win32api.GetMonitorInfo(handle)
            except Exception:
                continue
            rectangle = tuple(int(value) for value in info.get("Monitor", (0, 0, 0, 0)))
            if len(rectangle) != 4 or rectangle[2] <= rectangle[0] or rectangle[3] <= rectangle[1]:
                continue
            result.append(
                {
                    "rect": rectangle,
                    "is_primary": bool(int(info.get("Flags", 0)) & 1),
                    "device": str(info.get("Device") or ""),
                }
            )
        return result
    finally:
        if previous is not None:
            with contextlib.suppress(Exception):
                ctypes.windll.user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(previous))


class DesktopWallpaperCOM:
    """Minimal owned wrapper around the ``IDesktopWallpaper`` COM object."""

    def __init__(self) -> None:
        self._ptr = c_void_p()
        self._uninitialize = False
        self._open()

    def _open(self) -> None:
        if os.name != "nt":
            raise OSError("IDesktopWallpaper is only available on Windows")

        ole32 = ctypes.windll.ole32
        hr = ole32.CoInitializeEx(None, _COINIT_APARTMENTTHREADED)
        status = hr & 0xFFFFFFFF
        if status == _RPC_E_CHANGED_MODE:
            # A worker thread may already be initialized in MTA mode. The COM
            # object is agile enough for these calls; do not uninitialize a
            # context this wrapper did not create.
            logger.debug("COM already initialized in another apartment")
        elif _hresult_failed(hr):
            raise OSError(f"CoInitializeEx failed: {_hresult_text(hr)}")
        else:
            self._uninitialize = status in (0, _S_FALSE)

        ptr = c_void_p()
        hr = ole32.CoCreateInstance(
            byref(_GUID(_CLSID_DESKTOP_WALLPAPER)),
            None,
            _CLSCTX_ALL,
            byref(_GUID(_IID_IDESKTOP_WALLPAPER)),
            byref(ptr),
        )
        if _hresult_failed(hr) or not ptr.value:
            raise OSError(f"DesktopWallpaper COM object unavailable: {_hresult_text(hr)}")
        self._ptr = ptr
        self._vtable = ctypes.cast(ptr, POINTER(POINTER(c_void_p))).contents
        self._methods: dict[tuple[Any, ...], Any] = {}

    def _method(self, index: int, restype: Any, *argtypes: Any) -> Any:
        key = (index, restype, *argtypes)
        method = self._methods.get(key)
        if method is None:
            method = WINFUNCTYPE(restype, c_void_p, *argtypes)(self._vtable[index])
            self._methods[key] = method
        return method

    @staticmethod
    def _free_string(value: c_wchar_p) -> None:
        if value.value:
            ctypes.windll.ole32.CoTaskMemFree(ctypes.cast(value, c_void_p))

    def close(self) -> None:
        if self._ptr and self._ptr.value:
            with contextlib.suppress(Exception):
                self._method(2, c_long)(self._ptr)
            self._ptr = c_void_p()
        if self._uninitialize:
            with contextlib.suppress(Exception):
                ctypes.windll.ole32.CoUninitialize()
            self._uninitialize = False

    def __enter__(self) -> DesktopWallpaperCOM:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def _check(self, hr: int, action: str) -> None:
        if _hresult_failed(hr):
            raise OSError(f"{action} failed: {_hresult_text(hr)}")

    def get_monitors(self) -> list[dict[str, Any]]:
        """Return connected monitors with their COM id, rect and current image."""
        count = c_uint()
        self._check(self._method(6, c_long, POINTER(c_uint))(self._ptr, byref(count)), "GetMonitorDevicePathCount")
        physical = _physical_monitor_rects()
        monitors: list[dict[str, Any]] = []
        for index in range(int(count.value)):
            monitor_id = c_wchar_p()
            try:
                self._check(
                    self._method(5, c_long, c_uint, POINTER(c_wchar_p))(self._ptr, index, byref(monitor_id)),
                    "GetMonitorDevicePathAt",
                )
                if not monitor_id.value:
                    continue
                rect = _RECT()
                rect_hr = self._method(7, c_long, c_wchar_p, POINTER(_RECT))(
                    self._ptr, monitor_id, byref(rect)
                )
                if rect_hr == _S_FALSE or _hresult_failed(rect_hr):
                    # Disconnected monitors stay registered forever; skip them.
                    continue
                width = int(rect.right - rect.left)
                height = int(rect.bottom - rect.top)
                if width <= 0 or height <= 0:
                    continue
                match = next(
                    (item for item in physical if item["rect"] == (rect.left, rect.top, rect.right, rect.bottom)),
                    None,
                )
                wallpaper = c_wchar_p()
                try:
                    self._check(
                        self._method(4, c_long, c_wchar_p, POINTER(c_wchar_p))(
                            self._ptr, monitor_id, byref(wallpaper)
                        ),
                        "GetWallpaper",
                    )
                    wallpaper_path = wallpaper.value or None
                except OSError as exc:
                    logger.debug("Reading wallpaper for monitor {} failed: {}", index, exc)
                    wallpaper_path = None
                finally:
                    self._free_string(wallpaper)

                monitors.append(
                    {
                        "id": monitor_id.value,
                        "name": f"显示器 {len(monitors) + 1}",
                        "width": width,
                        "height": height,
                        "left": int(rect.left),
                        "top": int(rect.top),
                        "is_primary": bool(match and match["is_primary"]),
                        "wallpaper": wallpaper_path,
                    }
                )
            finally:
                self._free_string(monitor_id)

        monitors.sort(key=lambda item: (not item["is_primary"], item["left"], item["top"]))
        for index, monitor in enumerate(monitors):
            monitor["name"] = f"显示器 {index + 1}"
        return monitors

    def get_position(self) -> str:
        position = c_int()
        self._check(self._method(11, c_long, POINTER(c_int))(self._ptr, byref(position)), "GetPosition")
        return _POSITION_IDS.get(int(position.value), "fill")

    def set_position(self, position: str) -> None:
        code = _POSITION_CODES.get(position)
        if code is None:
            raise ValueError(f"unsupported wallpaper position: {position}")
        self._check(self._method(10, c_long, c_int)(self._ptr, code), "SetPosition")

    def set_wallpaper(self, monitor_id: str | None, path: str) -> None:
        self._check(
            self._method(3, c_long, c_wchar_p, c_wchar_p)(self._ptr, monitor_id, path),
            "SetWallpaper",
        )


def _validate_paths(paths: dict[str, str]) -> dict[str, str]:
    if not isinstance(paths, dict) or not paths:
        raise ValueError("未选择任何壁纸")
    resolved: dict[str, str] = {}
    for key, value in paths.items():
        path = str(value or "").strip()
        if not path:
            raise ValueError("壁纸路径为空")
        absolute = os.path.abspath(os.path.expanduser(path))
        if not os.path.isfile(absolute):
            raise FileNotFoundError(absolute)
        resolved[str(key)] = absolute
    return resolved


def get_wallpaper_options() -> dict[str, Any]:
    """Return connected monitors, the active position and available modes."""
    with DesktopWallpaperCOM() as wallpaper:
        monitors = wallpaper.get_monitors()
        position = wallpaper.get_position()
    return {
        "supported": True,
        "platform": "windows",
        "per_monitor": True,
        "virtual_screen": True,
        "positions": POSITION_DEFINITIONS,
        "monitors": monitors,
        "position": position,
    }


def apply_wallpaper_plan(target: str, position: str, paths: dict[str, str]) -> None:
    """Apply a wallpaper plan through ``IDesktopWallpaper``.

    ``target`` is ``global`` (same image everywhere), ``virtual`` (one image
    spanning the virtual desktop) or ``independent`` (per-monitor images keyed
    by monitor id). ``position`` is ignored for ``virtual`` because span is the
    defining fill mode of that target.
    """
    if target not in TARGETS:
        raise ValueError(f"未知的壁纸应用范围: {target}")
    resolved = _validate_paths(paths)
    if target == "independent" and position == "span":
        position = "fill"
    if position not in _POSITION_CODES:
        raise ValueError(f"未知的填充方式: {position}")

    with DesktopWallpaperCOM() as wallpaper:
        if target == "virtual":
            wallpaper.set_position("span")
            wallpaper.set_wallpaper(None, next(iter(resolved.values())))
            return

        if target == "independent":
            connected = {str(item["id"]): item for item in wallpaper.get_monitors()}
            for monitor_id, path in resolved.items():
                if monitor_id not in connected:
                    raise ValueError("显示器已断开，请重新打开设置窗口")
                wallpaper.set_wallpaper(monitor_id, path)
        else:
            wallpaper.set_wallpaper(None, next(iter(resolved.values())))
        wallpaper.set_position(position)

