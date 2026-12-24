from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.services import wallpaper_layout


class FakeDesktopWallpaper:
    instances: list[FakeDesktopWallpaper] = []

    def __init__(self) -> None:
        self.monitors = [
            {"id": "monitor-a", "name": "显示器 1", "width": 1920, "height": 1080},
            {"id": "monitor-b", "name": "显示器 2", "width": 2560, "height": 1440},
        ]
        self.position = "fill"
        self.calls: list[tuple[str, object, object]] = []
        FakeDesktopWallpaper.instances.append(self)

    def __enter__(self) -> FakeDesktopWallpaper:
        return self

    def __exit__(self, *_exc: object) -> None:
        return None

    def get_monitors(self) -> list[dict[str, object]]:
        return self.monitors

    def get_position(self) -> str:
        return self.position

    def set_position(self, position: str) -> None:
        self.calls.append(("position", position, None))

    def set_wallpaper(self, monitor_id: str | None, path: str) -> None:
        self.calls.append(("wallpaper", monitor_id, path))


class WallpaperLayoutTests(unittest.TestCase):
    def setUp(self) -> None:
        FakeDesktopWallpaper.instances.clear()
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "wallpaper.jpg"
        self.path.write_bytes(b"image")
        self.other = Path(self.temp.name) / "other.jpg"
        self.other.write_bytes(b"image")

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_options_report_monitors_and_position(self) -> None:
        with patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper):
            options = wallpaper_layout.get_wallpaper_options()

        self.assertTrue(options["supported"])
        self.assertTrue(options["per_monitor"])
        self.assertEqual(options["position"], "fill")
        self.assertEqual(len(options["monitors"]), 2)
        self.assertIn("span", {item["id"] for item in options["positions"]})

    def test_global_target_sets_all_and_position(self) -> None:
        with patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper):
            wallpaper_layout.apply_wallpaper_plan("global", "fit", {"default": str(self.path)})

        calls = FakeDesktopWallpaper.instances[0].calls
        self.assertEqual(calls, [("wallpaper", None, str(self.path)), ("position", "fit", None)])

    def test_virtual_target_forces_span(self) -> None:
        with patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper):
            wallpaper_layout.apply_wallpaper_plan("virtual", "center", {"default": str(self.path)})

        calls = FakeDesktopWallpaper.instances[0].calls
        self.assertEqual(calls, [("position", "span", None), ("wallpaper", None, str(self.path))])

    def test_independent_target_uses_monitor_ids(self) -> None:
        with patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper):
            wallpaper_layout.apply_wallpaper_plan(
                "independent",
                "fill",
                {"monitor-a": str(self.path), "monitor-b": str(self.other)},
            )

        calls = FakeDesktopWallpaper.instances[0].calls
        self.assertIn(("wallpaper", "monitor-a", str(self.path)), calls)
        self.assertIn(("wallpaper", "monitor-b", str(self.other)), calls)
        self.assertIn(("position", "fill", None), calls)

    def test_independent_target_rejects_unknown_monitor(self) -> None:
        with (
            patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper),
            self.assertRaises(ValueError),
        ):
            wallpaper_layout.apply_wallpaper_plan("independent", "fill", {"stale": str(self.path)})

    def test_missing_file_is_rejected_before_com(self) -> None:
        with (
            patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper),
            self.assertRaises(FileNotFoundError),
        ):
            wallpaper_layout.apply_wallpaper_plan("global", "fill", {"default": str(self.path) + ".missing"})

    def test_unknown_position_is_rejected(self) -> None:
        with (
            patch.object(wallpaper_layout, "DesktopWallpaperCOM", FakeDesktopWallpaper),
            self.assertRaises(ValueError),
        ):
            wallpaper_layout.apply_wallpaper_plan("global", "diagonal", {"default": str(self.path)})


if __name__ == "__main__":
    unittest.main()
