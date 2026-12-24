from __future__ import annotations

import time
import unittest
from contextlib import nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, RLock
from unittest.mock import MagicMock, patch

from backend.api import BackendAPI
from backend.services.dynamic_wallpaper import STATIC_SNAPSHOT_SETTLE_SECONDS, WindowsDynamicWallpaperService
from backend.settings_manager import SettingsStore


class FakeWindow:
    def __init__(self) -> None:
        self.scripts: list[str] = []
        self.urls: list[str] = []

    def evaluate_js(self, script: str) -> None:
        self.scripts.append(script)

    def load_url(self, url: str) -> None:
        self.urls.append(url)


class BlockingWindow(FakeWindow):
    def __init__(self, release: Event) -> None:
        super().__init__()
        self.started = Event()
        self.release = release

    def evaluate_js(self, script: str) -> None:
        self.started.set()
        self.release.wait(timeout=2)
        super().evaluate_js(script)


class DynamicWallpaperServiceTests(unittest.TestCase):
    def test_runtime_bounds_use_logical_pixels_at_common_dpi_scales(self) -> None:
        convert = WindowsDynamicWallpaperService._logical_runtime_bounds

        self.assertEqual(convert(0, 0, 1920, 1080, 96), (0, 0, 1920, 1080))
        self.assertEqual(convert(0, 0, 1920, 1080, 120), (0, 0, 1536, 864))
        self.assertEqual(convert(0, 0, 1920, 1080, 144), (0, 0, 1280, 720))
        self.assertEqual(convert(1920, 0, 2560, 1440, 144), (1280, 0, 1707, 960))

    def test_stop_releases_media_and_clears_references(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True
        service._media_path = "C:/video.mp4"
        service._media_revision = 4
        service._media_paths = {4: service._media_path}

        service.stop()

        self.assertEqual(window.scripts, [])
        self.assertEqual(window.urls, [])
        self.assertEqual(service._media_path, "")
        self.assertEqual(service._media_paths, {})
        self.assertEqual(service._media_revision, 5)
        self.assertFalse(service.requires_static_wallpaper_confirmation())

    @patch("backend.services.dynamic_wallpaper.threading.Thread")
    def test_start_returns_snapshot_without_running_diagnostics(self, thread_type: MagicMock) -> None:
        service = WindowsDynamicWallpaperService()
        service.diagnose = MagicMock()

        result = service.start("C:/video.mp4")

        thread_type.return_value.start.assert_called_once_with()
        service.diagnose.assert_not_called()
        self.assertTrue(result["operation_busy"])
        self.assertEqual(result["operation_phase"], "queued")
        service._operation_lock.release()

    @patch("backend.services.dynamic_wallpaper.threading.Thread")
    def test_start_releases_operation_lock_when_thread_fails(self, thread_type: MagicMock) -> None:
        service = WindowsDynamicWallpaperService()
        thread_type.return_value.start.side_effect = RuntimeError("thread failed")

        with self.assertRaisesRegex(RuntimeError, "thread failed"):
            service.start("C:/video.mp4")

        self.assertFalse(service._operation_lock.locked())
        self.assertEqual(service._operation_phase, "idle")

    def test_stop_requests_cancellation_while_start_is_busy(self) -> None:
        service = WindowsDynamicWallpaperService()
        self.assertTrue(service._operation_lock.acquire(blocking=False))

        result = service.stop()

        self.assertTrue(service._stop_requested.is_set())
        self.assertEqual(result["operation_phase"], "stopping")
        self.assertEqual(result["last_operation"], "stop-requested")
        service._operation_lock.release()

    @patch("backend.services.dynamic_wallpaper.threading.Thread")
    def test_repeated_scene_apply_keeps_only_latest_pending_revision(self, thread_type: MagicMock) -> None:
        service = WindowsDynamicWallpaperService()

        first = service.start_scene(1, "image")
        second = service.start_scene(2, "slideshow")
        third = service.start_scene(3, "video")

        self.assertTrue(first["operation_busy"])
        self.assertEqual(second["last_operation"], "apply-scene-requested")
        self.assertEqual(third["last_operation"], "apply-scene-requested")
        self.assertEqual(service._pending_scene, (3, "video"))
        thread_type.return_value.start.assert_called_once_with()
        service._operation_lock.release()

    @patch("backend.services.dynamic_wallpaper.os.name", "nt")
    def test_running_scene_navigates_existing_embedded_webview(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._prepared_window_handle = 1234
        service._attached = True
        service._scene_runtime_loaded = True
        service._base_url = "http://127.0.0.1:8123"
        service._api_token = "secret"
        self.assertTrue(service._operation_lock.acquire(blocking=False))

        service._run_scene_start(7, "slideshow")

        self.assertEqual(
            window.urls,
            ["http://127.0.0.1:8123/?token=secret#/dynamic/runtime?revision=7"],
        )
        self.assertEqual(service._last_operation, "switch-scene")
        self.assertEqual(service._runtime_type, "slideshow")
        self.assertFalse(service._operation_lock.locked())

    @patch("backend.services.dynamic_wallpaper.threading.Thread")
    def test_scene_submitted_during_stop_starts_after_cleanup(self, thread_type: MagicMock) -> None:
        service = WindowsDynamicWallpaperService()
        self.assertTrue(service._operation_lock.acquire(blocking=False))
        service.stop()
        service.start_scene(9, "slideshow")
        service._operation_lock.release()

        service._finish_requested_stop()
        service._start_pending_scene()

        self.assertFalse(service._stop_requested.is_set())
        self.assertIsNone(service._pending_scene)
        thread_type.return_value.start.assert_called_once_with()
        service._operation_lock.release()

    def test_stop_does_not_wait_for_blocked_slideshow_cleanup(self) -> None:
        release = Event()
        window = BlockingWindow(release)
        service = WindowsDynamicWallpaperService()
        service._window = window
        service._attached = True

        started_at = time.monotonic()
        result = service.stop()
        elapsed = time.monotonic() - started_at

        self.assertLess(elapsed, 0.2)
        self.assertFalse(result["running"])
        self.assertFalse(window.started.wait(timeout=0.05))
        release.set()

    def test_finish_requested_stop_clears_runtime_after_operation(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True
        service._stop_requested.set()

        service._finish_requested_stop()

        self.assertFalse(service._attached)
        self.assertFalse(service._stop_requested.is_set())
        self.assertEqual(window.scripts, [])
        self.assertEqual(window.urls, [])

    def test_diagnose_does_not_wait_for_slow_probe(self) -> None:
        service = WindowsDynamicWallpaperService()
        probe_started = Event()
        release_probe = Event()

        def slow_probe() -> None:
            probe_started.set()
            release_probe.wait(timeout=1)
            service._diagnostic_lock.release()

        service._run_diagnostic_probe = slow_probe

        result = service.diagnose()

        self.assertTrue(probe_started.wait(timeout=1))
        self.assertEqual(result["operation_phase"], "idle")
        self.assertTrue(service._diagnostic_lock.locked())
        release_probe.set()

    def test_inactive_service_rejects_old_telemetry(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._media_revision = 3
        service.update_telemetry({"media_revision": 3, "event": "playing"})
        self.assertFalse(service._telemetry["received"])

    def test_scene_url_places_hash_route_before_route_query(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._base_url = "http://127.0.0.1:8123"
        service._api_token = "secret"

        self.assertEqual(
            service.scene_url(42),
            "http://127.0.0.1:8123/?token=secret#/dynamic/runtime?revision=42",
        )

    def test_scene_controls_and_runtime_type(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True
        service._prepared_window_handle = 1
        service._host_ready.set()
        service._runtime_type = "slideshow"
        service._runtime_mode = "scene"

        service.control("next")
        service.control("previous")

        self.assertIn("__ltwDynamicRuntime?.next", window.scripts[0])
        self.assertIn("__ltwDynamicRuntime?.previous", window.scripts[1])
        snapshot = service._status_snapshot()
        self.assertEqual(snapshot["dynamic_type"], "slideshow")
        self.assertEqual(snapshot["runtime_mode"], "scene")

        service.stop()
        self.assertEqual(service._runtime_type, "")
        self.assertEqual(service._runtime_mode, "")

    def test_video_auto_control_uses_both_runtime_bridges(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True

        service.control("auto")

        self.assertIn("__ltwPlayer.auto", window.scripts[0])
        self.assertIn("__ltwDynamicRuntime?.auto", window.scripts[0])

    def test_scene_telemetry_uses_scene_revision(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._attached = True
        service._runtime_revision = 17

        service.update_telemetry({"media_revision": 17, "event": "playing", "paused": False})

        self.assertTrue(service._telemetry["received"])
        self.assertFalse(service._telemetry["paused"])

    def test_slideshow_change_queues_one_snapshot_per_sequence(self) -> None:
        service = WindowsDynamicWallpaperService(static_snapshot_enabled=lambda: True)
        service._attached = True
        service._window = FakeWindow()
        service._runtime_revision = 17
        service._queue_static_snapshot = MagicMock()

        payload = {
            "media_revision": 17,
            "event": "slideshow-change",
            "paused": False,
            "slideshow_sequence": 2,
        }
        service.update_telemetry(payload)
        service.update_telemetry(payload)

        service._queue_static_snapshot.assert_called_once_with(STATIC_SNAPSHOT_SETTLE_SECONDS)

    def test_snapshot_queue_keeps_every_slideshow_change(self) -> None:
        service = WindowsDynamicWallpaperService(static_snapshot_enabled=lambda: True)
        service._attached = True
        service._window = FakeWindow()

        service._queue_static_snapshot(1)
        service._queue_static_snapshot(1)

        self.assertEqual(len(service._static_snapshot_due_times), 2)

    @patch("backend.services.dynamic_wallpaper.set_sys_wallpaper")
    @patch("backend.services.dynamic_wallpaper.os.name", "nt")
    def test_snapshot_files_alternate_to_refresh_windows_cache(self, set_system: MagicMock) -> None:
        with TemporaryDirectory() as directory:
            service = WindowsDynamicWallpaperService(
                static_snapshot_enabled=lambda: True,
                static_snapshot_path=Path(directory) / "snapshot.jpg",
            )
            service._attached = True
            service._window = FakeWindow()
            service._workerw_handle = 1
            service._capture_runtime_window = MagicMock()

            service._capture_static_snapshot("periodic")
            service._capture_static_snapshot("slideshow")

        captured_paths = [call.args[1].name for call in service._capture_runtime_window.call_args_list]
        self.assertEqual(captured_paths, ["snapshot-0.jpg", "snapshot-1.jpg"])
        self.assertEqual(set_system.call_count, 2)

    def test_performance_action_uses_strongest_active_policy(self) -> None:
        conditions = {
            "other_application_focused": True,
            "other_application_maximized": False,
            "other_application_fullscreen": True,
            "other_application_audio": True,
            "on_battery": False,
        }
        settings = {
            "other_application_focused": "keep_running",
            "other_application_fullscreen": "mute",
            "other_application_audio": "stop",
        }

        action = WindowsDynamicWallpaperService._resolve_performance_action(conditions, settings)

        self.assertEqual(action, "stop")

    @patch.object(WindowsDynamicWallpaperService, "_using_battery", return_value=True)
    @patch.object(WindowsDynamicWallpaperService, "_other_application_playing_audio", return_value=True)
    @patch.object(
        WindowsDynamicWallpaperService,
        "_detect_foreground_conditions",
        side_effect=AttributeError("unsupported foreground API"),
    )
    def test_condition_probe_failure_does_not_disable_other_conditions(
        self,
        _foreground: MagicMock,
        _audio: MagicMock,
        _battery: MagicMock,
    ) -> None:
        conditions = WindowsDynamicWallpaperService._detect_performance_conditions()

        self.assertFalse(conditions["other_application_focused"])
        self.assertFalse(conditions["other_application_maximized"])
        self.assertFalse(conditions["other_application_fullscreen"])
        self.assertTrue(conditions["other_application_audio"])
        self.assertTrue(conditions["on_battery"])

    def test_performance_action_ignores_inactive_conditions(self) -> None:
        conditions = dict.fromkeys(
            (
                "other_application_focused",
                "other_application_maximized",
                "other_application_fullscreen",
                "other_application_audio",
                "on_battery",
            ),
            False,
        )

        action = WindowsDynamicWallpaperService._resolve_performance_action(
            conditions,
            {"on_battery": "pause"},
        )

        self.assertEqual(action, "keep_running")

    def test_performance_policy_controls_mute_and_pause_independently(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True

        service._apply_performance_action("pause", {"on_battery": True})
        service._apply_performance_action("mute", {"on_battery": False, "other_application_audio": True})

        self.assertIn("setPolicyMuted?.(false)", window.scripts[0])
        self.assertIn("setPolicyPaused?.(true)", window.scripts[1])
        self.assertIn("setPolicyMuted?.(true)", window.scripts[2])
        self.assertIn("setPolicyPaused?.(false)", window.scripts[3])

    def test_pause_policy_blocks_manual_resume(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        service._window = window
        service._attached = True
        service._performance_action = "pause"

        service.control("play")

        self.assertIn("setPolicyPaused?.(true)", window.scripts[0])

    def test_stop_policy_releases_scene_runtime_and_remembers_it(self) -> None:
        service = WindowsDynamicWallpaperService()
        window = FakeWindow()
        window.close = MagicMock()
        service._window = window
        service._attached = True
        service._runtime_mode = "scene"
        service._runtime_type = "slideshow"
        service._runtime_revision = 42

        service._apply_performance_action("stop", {"on_battery": True})

        self.assertFalse(service._attached)
        self.assertEqual(service._performance_resume, ("scene", 42, "slideshow"))
        self.assertEqual(service._performance_action, "stop")
        self.assertTrue(service.requires_static_wallpaper_confirmation())
        window.close.assert_called_once_with()

    def test_stop_policy_remembers_raw_video_settings(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._window = FakeWindow()
        service._attached = True
        service._runtime_mode = "raw-video"
        service._runtime_type = "video"
        service._media_path = "C:/wallpaper.mp4"
        service._video_muted = False
        service._video_loop = False
        service._video_playback_rate = 1.5

        service._apply_performance_action("stop", {"other_application_fullscreen": True})

        self.assertEqual(service._performance_resume, ("video", "C:/wallpaper.mp4", False, False, 1.5))

    def test_cleared_stop_policy_restarts_remembered_scene(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._performance_resume = ("scene", 19, "image")
        service._performance_action = "stop"
        service.start_scene = MagicMock(return_value={})

        service._apply_performance_action("keep_running", {"on_battery": False})

        service.start_scene.assert_called_once_with(19, "image")
        self.assertTrue(service._performance_restore_in_progress)

    def test_manual_stop_cancels_performance_restart(self) -> None:
        service = WindowsDynamicWallpaperService()
        service._performance_resume = ("scene", 19, "image")
        service._performance_action = "stop"

        service.stop()

        self.assertIsNone(service._performance_resume)
        self.assertEqual(service._performance_action, "keep_running")
        self.assertFalse(service.requires_static_wallpaper_confirmation())


class BackgroundWallpaperConfirmationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.api = BackendAPI.__new__(BackendAPI)
        self.api.store = MagicMock()
        self.api.store.transaction.return_value = nullcontext()
        self.api._storage_references_lock = RLock()
        self.api.dynamic_wallpaper_service = MagicMock()
        self.api._pending_wallpaper_lock = RLock()
        self.api._pending_static_wallpaper = None
        self.api._desktop_notify = MagicMock()
        self.api.add_to_history = MagicMock()

    @patch("backend.api.set_sys_wallpaper")
    def test_background_request_is_queued_and_not_applied(self, set_system: MagicMock) -> None:
        self.api.dynamic_wallpaper_service.requires_static_wallpaper_confirmation.return_value = True

        result = self.api._request_background_wallpaper("C:/still.jpg")

        self.assertTrue(result["queued"])
        self.assertEqual(self.api.get_pending_static_wallpaper()["path"], "C:/still.jpg")
        self.api._desktop_notify.assert_called_once()
        set_system.assert_not_called()

    @patch("backend.api.set_sys_wallpaper")
    def test_confirming_pending_request_stops_then_applies(self, set_system: MagicMock) -> None:
        self.api.dynamic_wallpaper_service.requires_static_wallpaper_confirmation.return_value = True
        self.api.dynamic_wallpaper_service.wait_until_idle.return_value = True
        calls: list[str] = []
        self.api.dynamic_wallpaper_service.stop.side_effect = lambda: calls.append("stop")
        set_system.side_effect = lambda _path: calls.append("set")
        queued = self.api._request_background_wallpaper("C:/still.jpg")

        result = self.api.resolve_pending_static_wallpaper(queued["task_id"], True)

        self.assertTrue(result["success"])
        self.assertEqual(calls, ["stop", "set"])
        self.assertIsNone(self.api.get_pending_static_wallpaper())

    def test_latest_background_request_replaces_previous_one(self) -> None:
        self.api.dynamic_wallpaper_service.requires_static_wallpaper_confirmation.return_value = True
        first = self.api._request_background_wallpaper("C:/first.jpg")
        second = self.api._request_background_wallpaper("C:/second.jpg")

        self.assertNotEqual(first["task_id"], second["task_id"])
        self.assertEqual(self.api.get_pending_static_wallpaper()["path"], "C:/second.jpg")


class DynamicWallpaperAutomationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.api = BackendAPI.__new__(BackendAPI)
        self.api.dynamic_wallpaper_service = MagicMock()
        self.api.get_dynamic_wallpaper_scene = MagicMock(return_value={
            "background": {
                "type": "slideshow",
                "path": "C:/old",
                "source": "folder",
                "folder_id": "",
                "items": [],
                "interval_seconds": 30,
                "transition": "fade",
                "transition_duration": 900,
                "shuffle": False,
                "muted": True,
                "volume": 1.0,
                "loop": True,
                "playback_rate": 1.0,
                "autoplay": True,
            },
            "widgets": [{"id": "clock", "type": "builtin:clock"}],
            "revision": 1,
        })
        self.api.save_dynamic_wallpaper_scene = MagicMock(side_effect=lambda scene: scene)
        self.api.start_dynamic_wallpaper_scene = MagicMock(return_value={"running": True})

    def test_slideshow_update_preserves_widgets(self) -> None:
        result = self.api.automation_dynamic_wallpaper({
            "action": "slideshow_transition",
            "transition": "wipe",
            "transition_duration": 1200,
        })

        saved = self.api.save_dynamic_wallpaper_scene.call_args.args[0]
        self.assertEqual(saved["widgets"], [{"id": "clock", "type": "builtin:clock"}])
        self.assertEqual(saved["background"]["transition"], "wipe")
        self.assertEqual(result["type"], "slideshow")

    def test_replace_video_can_start_paused(self) -> None:
        self.api.automation_dynamic_wallpaper({
            "action": "replace_video",
            "path": "C:/new.mp4",
            "video_action": "pause",
            "muted": False,
            "loop": False,
            "playback_rate": 1.5,
        })

        background = self.api.save_dynamic_wallpaper_scene.call_args.args[0]["background"]
        self.assertEqual(background["type"], "video")
        self.assertFalse(background["autoplay"])
        self.assertFalse(background["muted"])
        self.assertFalse(background["loop"])
        self.assertEqual(background["playback_rate"], 1.5)


class DynamicWallpaperWindowLifecycleTests(unittest.TestCase):
    def test_shutdown_destroys_hidden_widget_editor(self) -> None:
        api = BackendAPI.__new__(BackendAPI)
        api.dynamic_wallpaper_service = MagicMock()
        api._dynamic_editor_window = MagicMock()
        editor = api._dynamic_editor_window

        api.shutdown_dynamic_wallpaper()

        api.dynamic_wallpaper_service.shutdown.assert_called_once_with()
        editor.close.assert_called_once_with()
        self.assertIsNone(api._dynamic_editor_window)

    def test_scene_normalizes_builtin_widget_content(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "widgets": [
                {
                    "id": "note",
                    "type": "builtin:note",
                    "x": 10,
                    "y": 12,
                    "width": 30,
                    "height": 24,
                    "settings": {"title": "提醒", "content": "A" * 600, "ignored": "value"},
                },
            ],
        })

        settings = scene["widgets"][0]["settings"]
        self.assertEqual(settings["title"], "提醒")
        self.assertEqual(len(settings["content"]), 500)
        self.assertNotIn("ignored", settings)

    def test_scene_normalizes_widget_opacity_and_new_widget_settings(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "widgets": [
                {
                    "id": "progress",
                    "type": "builtin:progress",
                    "opacity": 0,
                    "background_opacity": 0.35,
                    "background_blur": False,
                    "settings": {"value": 125, "unit": "%", "ignored": True},
                },
            ],
        })

        widget = scene["widgets"][0]
        self.assertEqual(widget["opacity"], 0)
        self.assertEqual(widget["background_opacity"], 0.35)
        self.assertFalse(widget["background_blur"])
        self.assertEqual(widget["settings"], {"title": "本周进度", "value": 100, "unit": "%"})

        legacy = api._normalize_dynamic_scene({
            "widgets": [{"id": "clock", "type": "builtin:clock"}],
        })
        self.assertEqual(legacy["widgets"][0]["opacity"], 1)
        self.assertEqual(legacy["widgets"][0]["background_opacity"], 1)
        self.assertTrue(legacy["widgets"][0]["background_blur"])

    def test_scene_preserves_millisecond_revision(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({"revision": 1_800_000_000_000})

        self.assertEqual(scene["revision"], 1_800_000_000_000)

    def test_scene_normalizes_widget_style_fields(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "widgets": [
                {
                    "id": "styled",
                    "type": "builtin:clock",
                    "text_scale": 9,
                    "text_color": "dark",
                    "accent_color": "#12AB34",
                    "glass_effect": "refraction",
                },
                {
                    "id": "invalid",
                    "type": "builtin:clock",
                    "text_scale": 0.1,
                    "text_color": "blue",
                    "accent_color": "red",
                    "glass_effect": "bogus",
                },
            ],
        })

        styled = scene["widgets"][0]
        self.assertEqual(styled["text_scale"], 1.6)
        self.assertEqual(styled["text_color"], "dark")
        self.assertEqual(styled["accent_color"], "#12AB34")
        self.assertEqual(styled["glass_effect"], "refraction")
        invalid = scene["widgets"][1]
        self.assertEqual(invalid["text_scale"], 0.8)
        self.assertEqual(invalid["text_color"], "auto")
        self.assertEqual(invalid["accent_color"], "")
        self.assertEqual(invalid["glass_effect"], "none")
        legacy = api._normalize_dynamic_scene({"widgets": [{"id": "clock", "type": "builtin:clock"}]})
        self.assertEqual(legacy["widgets"][0]["glass_effect"], "none")

    def test_scene_normalizes_clock_seconds_setting(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "widgets": [{"id": "clock", "type": "builtin:clock", "settings": {"showSeconds": True}}],
        })

        self.assertTrue(scene["widgets"][0]["settings"]["showSeconds"])
        legacy = api._normalize_dynamic_scene({"widgets": [{"id": "clock", "type": "builtin:clock"}]})
        self.assertFalse(legacy["widgets"][0]["settings"]["showSeconds"])

    def test_scene_preserves_bounded_plugin_widget_settings(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "widgets": [
                {
                    "id": "plugin-widget",
                    "type": "plugin:com.example.sample:weather",
                    "settings": {
                        "city": "beijing",
                        "showDetails": True,
                        "threshold": 40,
                        "ignored-nested": {"bad": "object"},
                        "bad key": "dropped",
                        "long": "x" * 600,
                    },
                },
                {"id": "unknown", "type": "custom:thing", "settings": {"anything": "dropped"}},
            ],
        })

        plugin_settings = scene["widgets"][0]["settings"]
        self.assertEqual(plugin_settings["city"], "beijing")
        self.assertTrue(plugin_settings["showDetails"])
        self.assertEqual(plugin_settings["threshold"], 40)
        self.assertEqual(len(plugin_settings["long"]), 500)
        self.assertNotIn("ignored-nested", plugin_settings)
        self.assertNotIn("bad key", plugin_settings)
        self.assertEqual(scene["widgets"][1]["settings"], {})

    def test_scene_preserves_new_slideshow_transition(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({"background": {"transition": "iris"}})

        self.assertEqual(scene["background"]["transition"], "iris")

    def test_scene_normalizes_image_overlay_settings(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        scene = api._normalize_dynamic_scene({
            "background": {
                "overlay_effect": "fireflies",
                "overlay_density": 500,
                "overlay_speed": 0,
                "overlay_size": 9,
                "overlay_opacity": 0,
                "image_fit": "repeat",
            },
        })

        background = scene["background"]
        self.assertEqual(background["overlay_effect"], "fireflies")
        self.assertEqual(background["overlay_density"], 120)
        self.assertEqual(background["overlay_speed"], 0.25)
        self.assertEqual(background["overlay_size"], 2)
        self.assertEqual(background["overlay_opacity"], 0.1)
        self.assertEqual(background["image_fit"], "repeat")

    def test_scene_normalizes_video_volume(self) -> None:
        api = BackendAPI.__new__(BackendAPI)

        quiet = api._normalize_dynamic_scene({"background": {"volume": 0.35}})
        loud = api._normalize_dynamic_scene({"background": {"volume": 5}})

        self.assertEqual(quiet["background"]["volume"], 0.35)
        self.assertEqual(loud["background"]["volume"], 1)

    def test_saved_slideshow_items_are_resolved_not_persisted(self) -> None:
        api = BackendAPI.__new__(BackendAPI)
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "first.jpg").write_bytes(b"image")
            api.store = SettingsStore(root / "config.json")
            api.store.set("wallpaper.dynamic.static_snapshot.enabled", True)

            saved = api.save_dynamic_wallpaper_scene({
                "background": {
                    "type": "slideshow",
                    "source": "folder",
                    "path": str(root),
                    "items": ["C:/stale.jpg"],
                },
            })

            persisted = api.store.get("wallpaper.dynamic")

        self.assertEqual(saved["background"]["items"], [str((root / "first.jpg").resolve())])
        self.assertEqual(persisted["background"]["items"], [])
        self.assertTrue(persisted["static_snapshot"]["enabled"])

    def test_save_advances_from_persisted_revision(self) -> None:
        api = BackendAPI.__new__(BackendAPI)
        with TemporaryDirectory() as directory:
            api.store = SettingsStore(Path(directory) / "config.json")
            first = api.save_dynamic_wallpaper_scene({"revision": 8_000_000_000_000})
            second = api.save_dynamic_wallpaper_scene({"revision": 0})

        self.assertEqual(first["revision"], 8_000_000_000_001)
        self.assertEqual(second["revision"], first["revision"] + 1)


if __name__ == "__main__":
    unittest.main()
