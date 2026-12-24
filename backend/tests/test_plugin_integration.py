from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from unittest.mock import MagicMock, patch

import backend.api as api_module
from backend.api import BackendAPI
from backend.plugins import PluginManager
from backend.server import create_app
from fastapi.testclient import TestClient

PNG = b"\x89PNG\r\n\x1a\n" + b"plugin-image"


class _Store:
    def get(self, _key: str, default: object = None) -> object:
        return default

    def as_dict(self) -> dict[str, object]:
        return {}

    @contextmanager
    def transaction(self) -> Iterator[None]:
        yield


def _make_package(directory: Path) -> Path:
    package = directory / "sample.ltp"
    manifest = {
        "schema_version": 1,
        "id": "com.example.integration",
        "name": "Integration",
        "version": "1.0.0",
        "description": "Integration test plugin",
        "author": "Tests",
        "permissions": ["ui.pages"],
        "contributes": {
            "pages": [
                {
                    "id": "home",
                    "label": "Plugin Home",
                    "route": "/plugins/com.example.integration",
                    "blocks": [
                        {"type": "image", "src": "assets/cover.png", "alt": "Cover"},
                    ],
                }
            ]
        },
    }
    module = """
class Plugin:
    def on_start(self, context):
        context.set_setting("starts", context.get_setting("starts", 0) + 1)

    def on_stop(self, context):
        context.set_setting("stops", context.get_setting("stops", 0) + 1)

def setup(context):
    context.register_action("echo", lambda payload: payload)
    return Plugin()
"""
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr("module.py", module)
        archive.writestr("assets/cover.png", PNG)
        archive.writestr("assets/undeclared.png", PNG)
    return package


def _make_announcement_package(directory: Path) -> Path:
    package = directory / "announcer.ltp"
    manifest = {
        "schema_version": 2,
        "id": "com.example.announcer",
        "version": "1.0.0",
        "metadata": {
            "name": "Announcer",
            "summary": "Provides plugin announcements",
            "description": "Test announcement provider",
            "author": {"name": "Tests"},
            "license": "MIT",
            "privacy": {
                "summary": "No data collection.",
                "collects_personal_data": False,
                "collects_usage_data": False,
                "shares_data_with_third_parties": False,
                "network_access": False,
            },
        },
        "permissions": ["ui.announcements"],
        "contributes": {
            "announcements": [
                {"id": "feed", "label": "Plugin feed", "action": "list-notices"},
            ]
        },
    }
    module = """
def setup(context):
    def list_notices(payload):
        return [{
            "id": "hello",
            "title": "Plugin notice",
            "content_markdown": "Hello from plugin",
            "priority": "high",
            "action_url": "https://example.com/notice",
            "action_text": "Open",
        }]
    context.register_action("list-notices", list_notices)
"""
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr("module.py", module)
    return package


def _make_wallpaper_event_package(directory: Path) -> Path:
    package = directory / "wallpaper-events.ltp"
    manifest = {
        "schema_version": 1,
        "id": "com.example.wallpaper-events",
        "name": "Wallpaper Events",
        "version": "1.0.0",
        "description": "Records host wallpaper-changed events",
        "author": "Tests",
        "permissions": [],
        "contributes": {},
    }
    module = """
def setup(context):
    def handle(payload):
        events = context.get_setting("wallpaper.events", [])
        events.append(payload)
        context.set_setting("wallpaper.events", events)
    context.subscribe_event("wallpaper-changed", handle)
"""
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr("module.py", module)
    return package


def _make_metadata_asset_package(directory: Path) -> Path:
    package = directory / "metadata-assets.ltp"
    manifest = {
        "schema_version": 2,
        "id": "com.example.metadata-assets",
        "version": "1.0.0",
        "metadata": {
            "name": "Metadata Assets",
            "summary": "Metadata images",
            "description": "Shows icon and screenshots.",
            "author": {"name": "Tests"},
            "license": "MIT",
            "icon": "assets/icon.png",
            "screenshots": ["assets/shot.png"],
            "privacy": {
                "summary": "No data collection.",
                "collects_personal_data": False,
                "collects_usage_data": False,
                "shares_data_with_third_parties": False,
                "network_access": False,
            },
        },
        "permissions": [],
        "contributes": {},
    }
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr("module.py", "def setup(context):\n    return None\n")
        archive.writestr("assets/icon.png", PNG)
        archive.writestr("assets/shot.png", PNG)
        archive.writestr("assets/unlisted.png", PNG)
    return package


def _make_update_package(
    directory: Path,
    *,
    plugin_id: str = "com.example.integration",
    version: str = "1.1.0",
) -> Path:
    package = directory / f"update-{plugin_id}-{version}.ltp"
    manifest = {
        "schema_version": 1,
        "id": plugin_id,
        "name": "Integration",
        "version": version,
        "description": "Integration test plugin update",
        "author": "Tests",
        "permissions": [],
        "contributes": {},
    }
    module = "def setup(context):\n    context.register_action('echo', lambda payload: payload)\n"
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(manifest))
        archive.writestr("module.py", module)
    return package


class PluginIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.manager = PluginManager(
            data_dir=self.root / "data",
            config_dir=self.root / "config",
            cache_dir=self.root / "cache",
        )
        self.package = _make_package(self.root)
        self.stack = ExitStack()
        self.stack.enter_context(patch.object(api_module, "get_settings_store", return_value=_Store()))
        self.stack.enter_context(patch.object(api_module, "get_data_dir", return_value=self.root / "data"))
        self.stack.enter_context(patch.object(api_module, "get_config_dir", return_value=self.root / "config"))
        self.stack.enter_context(patch.object(api_module, "get_cache_dir", return_value=self.root / "cache"))
        self.stack.enter_context(patch.object(api_module, "PluginManager", return_value=self.manager))
        for service_name in (
            "BingService",
            "CNUService",
            "PexelsService",
            "PixivelService",
            "SpotlightService",
            "SniffService",
            "TimelineService",
            "ThemeService",
            "IntelligentMarketService",
            "LTWSService",
            "StorageService",
        ):
            self.stack.enter_context(patch.object(api_module, service_name, MagicMock()))
        self.api = BackendAPI()

    def tearDown(self) -> None:
        self.manager.shutdown()
        self.stack.close()
        self.temporary.cleanup()

    def test_rpc_wrappers_bootstrap_and_source_sanitization(self) -> None:
        self.api._show_file_dialog = MagicMock(return_value=str(self.package))

        installed = self.api.install_plugin_package()
        enabled = self.api.set_plugin_enabled("com.example.integration", True)
        invoked = self.api.invoke_plugin_action("com.example.integration", "echo", {"ok": True})
        listed = self.api.list_plugins()

        self.assertEqual(installed["source"], self.package.name)
        self.assertEqual(enabled["status"], "started")
        self.assertEqual(invoked["result"], {"ok": True})
        self.assertEqual(listed["plugins"][0]["source"], self.package.name)
        self.assertFalse(hasattr(self.api, "echo"))
        self.api.bing_service.query_daily.return_value = []
        self.api.ltws_service.list_sources.return_value = []
        self.api.spotlight_service.list_local_candidates.return_value = []
        self.api.get_sentence = MagicMock(return_value={})
        bootstrap = self.api.bootstrap()
        self.assertIsInstance(bootstrap["plugins"], list)
        self.assertEqual(bootstrap["plugins"][0]["id"], "com.example.integration")
        self.assertEqual(bootstrap["runtime"]["plugins"]["count"], 1)
        self.assertEqual(self.api.reload_plugin("com.example.integration")["status"], "started")
        self.assertEqual(self.api.set_plugin_enabled("com.example.integration", False)["status"], "disabled")
        self.assertEqual(self.api.remove_plugin("com.example.integration")["status"], "removed")

    def test_update_plugin_package_and_store_update_check(self) -> None:
        installed = self.api.install_plugin_package(str(self.package))
        self.assertEqual(installed["source"], self.package.name)

        update_package = _make_update_package(self.root)
        updated = self.api.update_plugin_package("com.example.integration", str(update_package))
        self.assertEqual(updated["status"], "installed")
        self.assertEqual(updated["change"], "updated")
        self.assertEqual(updated["previous_version"], "1.0.0")
        self.assertEqual(updated["source"], update_package.name)
        self.assertEqual(updated["manifest"]["version"], "1.1.0")
        self.assertEqual(updated["permission_changes"], {"added": [], "removed": ["ui.pages"]})

        other_package = _make_update_package(self.root, plugin_id="com.example.other", version="2.0.0")
        mismatch = self.api.update_plugin_package("com.example.integration", str(other_package))
        self.assertEqual(mismatch["status"], "error")
        self.assertIn("does not match", str(mismatch["error"]))

        self.api._show_file_dialog = MagicMock(return_value=None)
        cancelled = self.api.update_plugin_package("com.example.integration")
        self.assertEqual(cancelled["state"], "cancelled")
        self.assertEqual(cancelled["id"], "com.example.integration")

        self.api.store_service = MagicMock()
        self.api.store_service.list_resources.return_value = [
            {
                "id": "com.example.integration",
                "version": "1.2.0",
                "name": "Integration",
                "summary": "New version",
                "plugin": {},
            },
            {"id": "com.example.other", "version": "9.0.0", "name": "Other", "summary": "", "plugin": {}},
        ]
        updates = self.api.check_plugin_updates()
        self.assertEqual(updates["status"], "ok")
        self.assertEqual(len(updates["updates"]), 1)
        self.assertEqual(updates["updates"][0]["plugin_id"], "com.example.integration")
        self.assertEqual(updates["updates"][0]["current_version"], "1.1.0")
        self.assertEqual(updates["updates"][0]["version"], "1.2.0")

        self.api.store_service.list_resources.return_value = [
            {
                "id": "com.example.integration",
                "version": "1.0.0",
                "name": "Integration",
                "summary": "",
                "plugin": {},
            },
        ]
        self.assertEqual(self.api.check_plugin_updates()["updates"], [])

        self.api.store_service.list_resources.side_effect = RuntimeError("store unavailable")
        failed = self.api.check_plugin_updates()
        self.assertEqual(failed["status"], "error")
        self.assertIn("store unavailable", str(failed["error"]))

    def test_debug_snapshot_logs_and_clearing(self) -> None:
        self.api._show_file_dialog = MagicMock(return_value=str(self.package))
        self.api.install_plugin_package()
        enabled = self.api.set_plugin_enabled("com.example.integration", True)
        self.assertEqual(enabled["status"], "started")

        logs = self.api.get_plugin_logs("com.example.integration", 20)
        self.assertEqual(logs["status"], "ok")
        self.assertTrue(any("Plugin started" in entry["message"] for entry in logs["logs"]))

        snapshot = self.api.get_plugin_debug_snapshot("com.example.integration")
        self.assertEqual(snapshot["status"], "ok")
        self.assertEqual(snapshot["plugin"]["source"], self.package.name)
        self.assertEqual(snapshot["plugin"]["actions"], ["echo"])
        self.assertEqual(snapshot["settings"], {"starts": 1})
        self.assertIn("data", snapshot["storage"])
        self.assertIn("config", snapshot["storage"])
        self.assertIn("cache", snapshot["storage"])
        self.assertEqual(snapshot["error_reports"], [])

        action = self.api.invoke_plugin_action("com.example.integration", "missing-action")
        self.assertEqual(action["status"], "error")
        snapshot = self.api.get_plugin_debug_snapshot("com.example.integration")
        self.assertTrue(snapshot["error_reports"])
        self.assertEqual(snapshot["error_reports"][0]["phase"], "action")

        cleared = self.api.clear_plugin_logs("com.example.integration")
        self.assertEqual(cleared["logs"], [])
        self.assertEqual(self.api.get_plugin_logs("com.example.integration")["logs"], [])

        missing = self.api.get_plugin_debug_snapshot("com.example.missing")
        self.assertEqual(missing["status"], "error")
        self.assertIsNone(missing["plugin"])
        missing_logs = self.api.get_plugin_logs("com.example.missing")
        self.assertEqual(missing_logs["status"], "error")
        self.assertEqual(missing_logs["logs"], [])

    def test_wallpaper_changed_event_follows_successful_host_apply(self) -> None:
        package = _make_wallpaper_event_package(self.root)
        self.assertEqual(self.api.install_plugin_package(str(package))["status"], "installed")
        self.assertEqual(self.api.set_plugin_enabled("com.example.wallpaper-events", True)["status"], "started")
        environment = MagicMock()
        self.api.desktop_environment = environment
        self.api.add_to_history = MagicMock()
        self.api.dynamic_wallpaper_service.requires_static_wallpaper_confirmation = MagicMock(return_value=False)
        first = self.root / "wallpapers" / "forest.jpg"
        second = self.root / "wallpapers" / "valley.png"
        first.parent.mkdir(parents=True, exist_ok=True)
        first.write_bytes(b"jpg")
        second.write_bytes(b"png")

        def events() -> list[dict[str, str]]:
            snapshot = self.manager.get_debug_snapshot("com.example.wallpaper-events")
            return snapshot["settings"]["wallpaper"]["events"]

        applied = self.api.set_wallpaper(str(first))
        self.assertTrue(applied["success"])
        environment.set_wallpaper.assert_called_once_with(str(first))
        self.assertEqual(events(), [{"path": str(first), "filename": "forest.jpg", "source": "app"}])

        environment.set_wallpaper.side_effect = RuntimeError("desktop set failed")
        failed = self.api.set_wallpaper(str(first))
        self.assertFalse(failed["success"])
        self.assertEqual(len(events()), 1)

        environment.set_wallpaper.side_effect = None
        plan = self.api.set_wallpaper_advanced(
            "global",
            "fill",
            {"a": str(first), "b": str(first), "c": str(second)},
        )
        self.assertTrue(plan["success"])
        environment.set_wallpaper_advanced.assert_called_once_with(
            "global",
            "fill",
            {"a": str(first), "b": str(first), "c": str(second)},
        )
        self.assertEqual([entry["filename"] for entry in events()[1:]], ["forest.jpg", "valley.png"])

        direct = self.api.set_desktop_wallpaper(str(second))
        self.assertTrue(direct["success"])
        self.assertEqual(events()[-1], {"path": str(second), "filename": "valley.png", "source": "app"})

        virtual = self.api._apply_virtual_desktop_plan("virtual_screen", "fill", {"default": str(first)})
        self.assertTrue(virtual)
        self.assertEqual(events()[-1], {"path": str(first), "filename": "forest.jpg", "source": "app"})
        self.assertEqual(len(events()), 5)

    def test_announcements_api_merges_plugin_provider_and_persists_dismissals(self) -> None:
        package = _make_announcement_package(self.root)
        self.assertEqual(self.api.install_plugin_package(str(package))["status"], "installed")
        self.assertEqual(self.api.set_plugin_enabled("com.example.announcer", True)["status"], "started")
        self.api.store_service = MagicMock()
        self.api.store_service.base_url.return_value = "https://store.example/"

        with patch("backend.services.announcements.requests.get", side_effect=RuntimeError("offline")):
            result = self.api.get_announcements(refresh=True)
            self.assertEqual(result["state"], "ok")
            plugin_items = [item for item in result["announcements"] if item["source"] == "plugin"]
            self.assertEqual(len(plugin_items), 1)
            item = plugin_items[0]
            self.assertEqual(item["id"], "plugin:com.example.announcer:hello")
            self.assertEqual(item["plugin_name"], "Announcer")
            self.assertEqual(item["title"], "Plugin notice")
            self.assertEqual(item["priority"], "high")

            dismissed = self.api.dismiss_announcement(item["id"])
            self.assertEqual(dismissed["status"], "ok")
            self.assertIsNone(dismissed["until"])
            after = self.api.get_announcements(include_dismissed=False)
            self.assertNotIn(item["id"], [entry["id"] for entry in after["announcements"]])
            included = self.api.get_announcements(include_dismissed=True)
            hidden = next(entry for entry in included["announcements"] if entry["id"] == item["id"])
            self.assertTrue(hidden["dismissed"])

        invalid = self.api.dismiss_announcement("bad id!")
        self.assertEqual(invalid["status"], "error")

    def test_metadata_images_resolve_when_installed_even_before_enable(self) -> None:
        package = _make_metadata_asset_package(self.root)
        self.assertEqual(self.api.install_plugin_package(str(package))["status"], "installed")

        icon = BackendAPI._resolve_plugin_asset(self.manager, "com.example.metadata-assets", "assets/icon.png")
        shot = BackendAPI._resolve_plugin_asset(self.manager, "com.example.metadata-assets", "assets/shot.png")
        self.assertEqual(icon, (PNG, "image/png"))
        self.assertEqual(shot, (PNG, "image/png"))
        self.assertIsNone(
            BackendAPI._resolve_plugin_asset(self.manager, "com.example.metadata-assets", "assets/unlisted.png")
        )
        self.assertIsNone(
            BackendAPI._resolve_plugin_asset(self.manager, "com.example.metadata-assets", "../assets/icon.png")
        )
        self.assertEqual(self.api.set_plugin_enabled("com.example.metadata-assets", True)["status"], "started")
        self.assertEqual(
            BackendAPI._resolve_plugin_asset(self.manager, "com.example.metadata-assets", "assets/icon.png"),
            (PNG, "image/png"),
        )

    def test_asset_helper_allows_only_started_declared_images(self) -> None:
        self.api.install_plugin_package(str(self.package))
        self.api.set_plugin_enabled("com.example.integration", True)

        resolved = BackendAPI._resolve_plugin_asset(self.manager, "com.example.integration", "assets/cover.png")
        self.assertIsNotNone(resolved)
        assert resolved is not None
        self.assertEqual(resolved[0], PNG)
        self.assertEqual(resolved[1], "image/png")

        rejected = (
            "assets/undeclared.png",
            "module.py",
            "plugin.json",
            ".install.json",
            "../outside.png",
            "assets/../../outside.png",
            "assets\\cover.png",
            "/assets/cover.png",
            "assets/%2e%2e/outside.png",
            "assets//cover.png",
            "assets/cover.png.",
        )
        for path in rejected:
            with self.subTest(path=path):
                self.assertIsNone(BackendAPI._resolve_plugin_asset(self.manager, "com.example.integration", path))
        self.assertIsNone(BackendAPI._resolve_plugin_asset(self.manager, "com.example.unknown", "assets/cover.png"))

        outside = self.root / "outside.png"
        outside.write_bytes(PNG)
        link = self.manager.plugins_dir / "com.example.integration" / "assets" / "cover.png"
        link.unlink()
        try:
            link.symlink_to(outside)
        except OSError:
            pass
        else:
            self.assertIsNone(
                BackendAPI._resolve_plugin_asset(self.manager, "com.example.integration", "assets/cover.png")
            )

        self.api.set_plugin_enabled("com.example.integration", False)
        self.assertIsNone(BackendAPI._resolve_plugin_asset(self.manager, "com.example.integration", "assets/cover.png"))

    def test_fastapi_lifecycle_and_authenticated_asset_route(self) -> None:
        self.api.install_plugin_package(str(self.package))
        self.api.set_plugin_enabled("com.example.integration", True)
        self.manager.shutdown()
        frontend = self.root / "frontend"
        frontend.mkdir()
        (frontend / "index.html").write_text("<!doctype html>", encoding="utf-8")

        app = create_app(self.api, "secret", frontend)
        with TestClient(app, headers={"host": "127.0.0.1"}) as client:
            settings_path = self.root / "config" / "plugins" / "com.example.integration" / "settings.json"
            settings = json.loads(settings_path.read_text(encoding="utf-8"))
            self.assertEqual(settings, {"starts": 2, "stops": 1})

            unauthorized = client.get("/api/plugin-assets/com.example.integration/assets/cover.png")
            response = client.get("/api/plugin-assets/com.example.integration/assets/cover.png?token=secret")
            encoded = client.get("/api/plugin-assets/com.example.integration/assets/%252e%252e/cover.png?token=secret")
            self.assertEqual(unauthorized.status_code, 401)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.content, PNG)
            self.assertEqual(response.headers["content-type"], "image/png")
            self.assertEqual(response.headers["x-content-type-options"], "nosniff")
            self.assertEqual(response.headers["cache-control"], "private, max-age=3600")
            self.assertEqual(encoded.status_code, 404)

        settings = json.loads(settings_path.read_text(encoding="utf-8"))
        self.assertEqual(settings, {"starts": 2, "stops": 2})
        self.manager.shutdown()
        settings = json.loads(settings_path.read_text(encoding="utf-8"))
        self.assertEqual(settings, {"starts": 2, "stops": 2})


if __name__ == "__main__":
    unittest.main()
