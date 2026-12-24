from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from backend.services.virtual_desktop import VirtualDesktopAccessor, VirtualDesktopWallpaperService


class FakeAccessor:
    def __init__(self) -> None:
        self.available = True
        self.error = ""
        self.current = 0
        self.count = 2
        self.names = {0: "", 1: "工作"}
        self.path = Path("fake.dll")

    def current_desktop(self) -> int:
        return self.current

    def desktop_count(self) -> int:
        return self.count

    def desktop_name(self, index: int) -> str:
        return self.names.get(index, "")


class VirtualDesktopWallpaperServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.image = self.root / "wallpaper.jpg"
        self.image.write_bytes(b"image")
        self.other = self.root / "other.jpg"
        self.other.write_bytes(b"image")
        self.accessor = FakeAccessor()
        self.applied: list[tuple[str, str, dict[str, str]]] = []
        self.service = VirtualDesktopWallpaperService(
            self.root / "state.json",
            lambda target, position, paths: self.applied.append((target, position, paths)) or True,
            accessor=self.accessor,
        )
        self.service.start = MagicMock()

    def tearDown(self) -> None:
        self.temp.cleanup()

    def _plan(self, path: Path | None = None, target: str = "global", position: str = "fill") -> dict:
        return {
            "target": target,
            "position": position,
            "paths": {"default": str(path or self.image)},
            "title": "测试壁纸",
        }

    def test_describe_reports_desktops_and_empty_state(self) -> None:
        status = self.service.describe()

        self.assertTrue(status["available"])
        self.assertFalse(status["enabled"])
        self.assertEqual(status["current"], 0)
        self.assertEqual(status["desktops"][1]["name"], "工作")
        self.assertEqual(status["configured_count"], 0)

    def test_save_merges_plans_and_auto_enables(self) -> None:
        status = self.service.save_plans({"0": self._plan()})

        self.assertTrue(status["enabled"])
        self.assertEqual(status["configured_count"], 1)
        self.assertTrue(status["desktops"][0]["configured"])
        self.assertEqual(self.applied[-1][0], "global")

        status = self.service.save_plans({"1": self._plan(target="virtual", position="span")})
        self.assertEqual(status["configured_count"], 2)
        self.assertTrue(status["desktops"][1]["configured"])

    def test_poll_applies_matching_plan_after_switch(self) -> None:
        self.service.save_plans({"0": self._plan(self.image), "1": self._plan(self.other, "virtual", "span")})
        self.service._last_desktop = 0
        self.accessor.current = 1
        self.applied.clear()

        self.assertTrue(self.service.poll_once())
        self.assertEqual(self.applied, [("virtual", "span", {"default": str(self.other)})])

    def test_poll_does_not_apply_unknown_desktop(self) -> None:
        self.service.save_plans({"0": self._plan()})
        self.service._last_desktop = 0
        self.accessor.current = 1
        self.applied.clear()

        self.assertFalse(self.service.poll_once())
        self.assertEqual(self.applied, [])

    def test_dynamic_wallpaper_blocks_application(self) -> None:
        service = VirtualDesktopWallpaperService(
            self.root / "blocked.json",
            lambda *_: self.fail("must not apply"),
            can_apply=lambda: False,
            accessor=self.accessor,
        )
        service.start = MagicMock()
        status = service.save_plans({"0": self._plan()})

        self.assertTrue(status["enabled"])
        self.assertFalse(service.poll_once())
        self.assertEqual(service.describe()["configured_count"], 1)

    def test_remove_plan_and_disable(self) -> None:
        self.service.save_plans({"0": self._plan(), "1": self._plan(self.other)})
        status = self.service.remove_plan(0)
        self.assertEqual(status["configured_count"], 1)
        self.assertFalse(status["desktops"][0]["configured"])

        status = self.service.set_enabled(False)
        self.assertFalse(status["enabled"])

    def test_missing_file_is_rejected(self) -> None:
        with self.assertRaises(FileNotFoundError):
            self.service.save_plans({"0": self._plan(self.root / "missing.jpg")})

    def test_unknown_target_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self.service.save_plans({"0": self._plan(target="desktop")})

    def test_rebase_paths_updates_and_persists(self) -> None:
        self.service.save_plans({"0": self._plan(self.image)})
        replacement = self.root / "moved.jpg"
        replacement.write_bytes(b"image")
        self.service.rebase_paths({str(self.image).lower(): str(replacement)})

        self.assertEqual(self.service.describe()["desktops"][0]["path"], str(replacement))
        reloaded = VirtualDesktopWallpaperService(
            self.root / "state.json",
            lambda *_: True,
            accessor=self.accessor,
        )
        self.assertEqual(reloaded.describe()["desktops"][0]["path"], str(replacement))

    def test_referenced_paths_include_all_plans(self) -> None:
        self.service.save_plans({
            "0": self._plan(self.image),
            "1": {"target": "independent", "position": "fill", "paths": {"a": str(self.image), "b": str(self.other)}},
        })

        self.assertEqual(self.service.referenced_paths(), {str(self.image), str(self.other)})


class VirtualDesktopAccessorSelectionTests(unittest.TestCase):
    def _candidates(self, build: int, ubr: int) -> list[Path]:
        accessor = object.__new__(VirtualDesktopAccessor)
        with (
            patch("backend.services.virtual_desktop._windows_build", return_value=build),
            patch("backend.services.virtual_desktop._windows_ubr", return_value=ubr),
        ):
            return accessor._candidates(None)

    def test_windows_10_uses_legacy_binary(self) -> None:
        self.assertEqual(self._candidates(19045, 0)[0].name, "VirtualDesktopAccessor-win10.dll")

    def test_windows_11_23h2_uses_23h2_binary(self) -> None:
        self.assertEqual(self._candidates(22631, 5000)[0].name, "VirtualDesktopAccessor-win11-23h2.dll")

    def test_patched_24h2_uses_current_binary(self) -> None:
        self.assertEqual(self._candidates(26100, 2605)[0].name, "VirtualDesktopAccessor.dll")

    def test_unpatched_24h2_is_disabled(self) -> None:
        self.assertEqual(self._candidates(26100, 2400), [])

    def test_unsupported_windows_11_21h2_is_disabled(self) -> None:
        self.assertEqual(self._candidates(22000, 1000), [])



if __name__ == "__main__":
    unittest.main()
