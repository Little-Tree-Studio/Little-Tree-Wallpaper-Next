from __future__ import annotations

import builtins
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from backend.plugins import PLUGIN_API_VERSION, PluginError, PluginManager

PNG = b"\x89PNG\r\n\x1a\n" + b"test-image"


def manifest(**updates: object) -> dict[str, object]:
    value: dict[str, object] = {
        "schema_version": 1,
        "id": "com.example.sample",
        "name": "Sample",
        "version": "1.0.0",
        "description": "Test plugin",
        "author": "Tests",
        "permissions": [],
        "contributes": {},
    }
    value.update(updates)
    return value


def make_package(
    directory: Path,
    plugin_manifest: dict[str, object] | None = None,
    module: str = "def setup(context):\n    return None\n",
    *,
    entries: dict[str, bytes | str] | None = None,
    name: str = "sample.ltp",
) -> Path:
    path = directory / name
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("plugin.json", json.dumps(plugin_manifest or manifest()))
        archive.writestr("module.py", module)
        for entry_name, content in (entries or {}).items():
            archive.writestr(entry_name, content)
    return path


class PluginManagerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.data_dir = self.root / "data"
        self.config_dir = self.root / "config"
        self.cache_dir = self.root / "cache"
        self.packages_dir = self.root / "packages"
        self.packages_dir.mkdir()
        self.manager = self.new_manager()

    def tearDown(self) -> None:
        self.manager.shutdown()
        self.temporary.cleanup()

    def new_manager(self) -> PluginManager:
        return PluginManager(data_dir=self.data_dir, config_dir=self.config_dir, cache_dir=self.cache_dir)

    def install(self, **kwargs: object) -> dict[str, object]:
        package = make_package(self.packages_dir, **kwargs)
        return self.manager.install_package(package)

    def test_install_package_extracts_files_and_reports_hash(self) -> None:
        result = self.install(entries={"assets/icon.png": PNG})

        self.assertEqual(result["status"], "installed")
        self.assertEqual(result["state"], "disabled")
        self.assertEqual(len(str(result["package_hash"])), 64)
        install_dir = self.data_dir / "plugins" / "com.example.sample"
        self.assertTrue((install_dir / "plugin.json").is_file())
        self.assertEqual((install_dir / "assets" / "icon.png").read_bytes(), PNG)
        listed = self.manager.list_plugins()["plugins"]
        self.assertEqual(len(listed), 1)
        self.assertEqual(listed[0]["manifest"]["entrypoint"], "module.py:setup")

    def test_install_rejects_traversal_absolute_duplicate_and_executable_entries(self) -> None:
        bad_entries = [
            {"../outside.py": "pass"},
            {"C:/outside.py": "pass"},
            {"MODULE.py": "pass"},
            {"native.dll": b"MZ"},
            {"folder./alias.py": "pass"},
            {"folder/code.py:stream": "pass"},
            {"CON.py": "pass"},
        ]
        for index, entries in enumerate(bad_entries):
            with self.subTest(entries=entries):
                package = make_package(self.packages_dir, entries=entries, name=f"bad-{index}.ltp")
                result = self.manager.install_package(package)
                self.assertEqual(result["status"], "error")
        self.assertFalse((self.root / "outside.py").exists())

    def test_install_rejects_invalid_manifest_and_missing_entrypoint(self) -> None:
        cases = [
            manifest(schema_version=3),
            manifest(id="Bad ID"),
            manifest(version="latest"),
            manifest(entrypoint="../module.py:setup"),
            manifest(entrypoint="missing.py:setup"),
            manifest(permissions=["host.everything"]),
        ]
        for index, value in enumerate(cases):
            with self.subTest(value=value):
                package = make_package(self.packages_dir, value, name=f"invalid-{index}.ltp")
                result = self.manager.install_package(package)
                self.assertEqual(result["status"], "error")

    def test_enable_loads_action_settings_paths_and_contributions(self) -> None:
        plugin_manifest = manifest(
            permissions=["ui.pages", "ui.navigation", "ui.buttons"],
            contributes={
                "pages": [
                    {
                        "id": "home",
                        "label": "Plugin Home",
                        "route": "/plugins/com.example.sample",
                        "blocks": [
                            {"type": "heading", "text": "Hello", "level": 2},
                            {"type": "button", "label": "Count", "action": "count", "payload": {"step": 1}},
                        ],
                    }
                ],
                "navigation": [{"id": "nav", "label": "Sample", "page": "home"}],
                "buttons": [{"id": "toolbar", "label": "Count", "action": "count"}],
            },
        )
        module = """
def setup(context):
    assert not hasattr(context, "store")
    assert not hasattr(context, "token")
    assert not hasattr(context, "backend_api")
    context.set_setting("counter.value", 3)
    def count(payload):
        current = context.get_setting("counter.value", 0)
        current += payload.get("step", 1)
        context.set_setting("counter.value", current)
        return {"count": current, "plugin": context.plugin_id}
    context.register_action("count", count)
"""
        self.install(plugin_manifest=plugin_manifest, module=module)

        enabled = self.manager.set_enabled("com.example.sample", True)
        invoked = self.manager.invoke("com.example.sample", "count", {"step": 2})

        self.assertEqual(enabled["status"], "started")
        self.assertEqual(invoked["status"], "ok")
        self.assertEqual(invoked["result"], {"count": 5, "plugin": "com.example.sample"})
        self.assertEqual(enabled["contributions"]["pages"][0]["route"], "/plugins/com.example.sample")
        settings_path = self.config_dir / "plugins" / "com.example.sample" / "settings.json"
        self.assertEqual(json.loads(settings_path.read_text())["counter"]["value"], 5)
        self.assertTrue((self.data_dir / "plugin_data" / "com.example.sample").is_dir())
        self.assertTrue((self.cache_dir / "plugins" / "com.example.sample").is_dir())

    def test_event_subscription_delivers_json_payload(self) -> None:
        module = """
def setup(context):
    def handle(payload):
        context.set_setting('last.event', payload)
    context.subscribe_event('wallpaper-changed', handle)
"""
        self.install(module=module)
        self.assertEqual(self.manager.set_enabled("com.example.sample", True)["status"], "started")

        result = self.manager.publish_event("wallpaper-changed", {"path": "C:/wallpaper.jpg"})

        self.assertEqual(result["delivered"], 1)
        self.assertEqual(
            json.loads((self.config_dir / "plugins" / "com.example.sample" / "settings.json").read_text()),
            {"last": {"event": {"path": "C:/wallpaper.jpg"}}},
        )

    def test_event_callback_timeout_isolated(self) -> None:
        module = """
import time
def setup(context):
    context.subscribe_event('slow-event', lambda payload: time.sleep(10))
"""
        self.install(module=module, name="slow.ltp")
        self.manager.set_enabled("com.example.sample", True)

        result = self.manager.publish_event("slow-event", {})

        self.assertEqual(result["delivered"], 0)
        self.assertIn("timed out", result["errors"][0])

    def test_plugin_entrypoint_supports_relative_module_imports(self) -> None:
        module = """
from .helper import message

def setup(context):
    context.register_action("message", lambda payload: message())
"""
        self.install(module=module, entries={"helper.py": "def message():\n    return 'from helper'\n"})

        enabled = self.manager.set_enabled("com.example.sample", True)
        invoked = self.manager.invoke("com.example.sample", "message")

        self.assertEqual(enabled["status"], "started")
        self.assertEqual(invoked["result"], "from helper")

    def test_start_and_stop_hooks_are_idempotent(self) -> None:
        module = """
class Plugin:
    def on_start(self, context):
        context.set_setting("starts", context.get_setting("starts", 0) + 1)
    def on_stop(self, context):
        context.set_setting("stops", context.get_setting("stops", 0) + 1)

def setup(context):
    return Plugin()
"""
        self.install(module=module)

        self.manager.set_enabled("com.example.sample", True)
        self.manager.set_enabled("com.example.sample", True)
        self.manager.set_enabled("com.example.sample", False)
        self.manager.set_enabled("com.example.sample", False)

        settings = json.loads((self.config_dir / "plugins" / "com.example.sample" / "settings.json").read_text())
        self.assertEqual(settings, {"starts": 1, "stops": 1})

    def test_enabled_state_persists_and_start_enabled_isolates_broken_plugin(self) -> None:
        self.install(module="def setup(context):\n    context.register_action('ping', lambda payload: 'pong')\n")
        self.manager.set_enabled("com.example.sample", True)
        self.manager.shutdown()

        broken_manifest = manifest(id="com.example.broken", name="Broken")
        broken_package = make_package(
            self.packages_dir,
            broken_manifest,
            "def setup(context):\n    raise RuntimeError('broken setup')\n",
            name="broken.ltp",
        )
        self.manager = self.new_manager()
        self.manager.install_package(broken_package)
        self.manager.set_enabled("com.example.broken", True)
        self.manager.shutdown()

        self.manager = self.new_manager()
        result = self.manager.start_enabled()
        by_id = {item["id"]: item for item in result["plugins"]}

        self.assertEqual(by_id["com.example.sample"]["status"], "started")
        self.assertEqual(by_id["com.example.broken"]["status"], "error")
        self.assertTrue(by_id["com.example.broken"]["enabled"])
        self.assertEqual(self.manager.invoke("com.example.sample", "ping")["result"], "pong")
        state = json.loads((self.config_dir / "plugins" / "state.json").read_text())
        self.assertEqual(state["enabled"], ["com.example.broken", "com.example.sample"])

        disabled = self.manager.set_enabled("com.example.broken", False)
        self.assertFalse(disabled["enabled"])
        self.assertEqual(disabled["state"], "disabled")

    def test_contribution_permissions_and_references_are_enforced(self) -> None:
        cases = [
            manifest(contributes={"pages": [{"id": "page", "label": "Page", "route": "/page"}]}),
            manifest(contributes={"styles": [{"id": "style", "scope": "global", "css": "body{}"}]}),
            manifest(
                permissions=["ui.theme"],
                contributes={"theme": [{"id": "theme", "label": "Theme", "variables": {"color": "red"}}]},
            ),
            manifest(
                permissions=["ui.navigation"],
                contributes={"navigation": [{"id": "nav", "label": "Missing", "page": "no-page"}]},
            ),
        ]
        for index, value in enumerate(cases):
            with self.subTest(value=value):
                package = make_package(self.packages_dir, value, name=f"permissions-{index}.ltp")
                self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_runtime_contributions_and_action_results_are_validated(self) -> None:
        plugin_manifest = manifest(permissions=["ui.overlay"])
        module = """
def setup(context):
    context.register_action("bad", lambda payload: {"value": object()})
    context.contribute("overlays", {
        "id": "notice",
        "label": "Notice",
        "blocks": [{"type": "text", "text": "Runtime contribution"}],
    })
"""
        self.install(plugin_manifest=plugin_manifest, module=module)
        enabled = self.manager.set_enabled("com.example.sample", True)

        self.assertEqual(enabled["contributions"]["overlays"][0]["id"], "notice")
        self.assertEqual(self.manager.invoke("com.example.sample", "bad")["status"], "error")
        self.assertEqual(self.manager.invoke("com.example.sample", "bad", object())["status"], "error")

    def test_widget_contributions_require_permission_and_normalize_size(self) -> None:
        descriptor = {
            "id": "weather",
            "label": "Weather",
            "description": "Current conditions",
            "default_size": {"width": 32, "height": 20},
            "blocks": [{"type": "text", "text": "Sunny"}],
        }
        rejected = self.install(
            plugin_manifest=manifest(contributes={"widgets": [descriptor]}),
            name="widget-rejected.ltp",
        )
        self.assertEqual(rejected["status"], "error")

        accepted_package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.widgets",
                permissions=["ui.widgets"],
                contributes={"widgets": [descriptor]},
            ),
            name="widget-accepted.ltp",
        )
        accepted = self.manager.install_package(accepted_package)
        self.assertEqual(accepted["manifest"]["contributes"]["widgets"][0]["default_size"], {"width": 32, "height": 20})

    def test_widget_contributions_reject_interactive_buttons(self) -> None:
        package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.interactive-widget",
                permissions=["ui.widgets"],
                contributes={
                    "widgets": [{
                        "id": "interactive",
                        "label": "Interactive",
                        "default_size": {"width": 24, "height": 20},
                        "blocks": [{"type": "button", "label": "Run", "action": "run"}],
                    }],
                },
            ),
            name="interactive-widget.ltp",
        )

        self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_widget_settings_and_refresh_are_normalized(self) -> None:
        descriptor = {
            "id": "dashboard",
            "label": "Dashboard",
            "default_size": {"width": 34, "height": 26},
            "settings": [
                {"key": "city", "label": "城市", "type": "select", "default": "beijing", "options": [
                    {"value": "beijing", "label": "北京"},
                    {"value": "shanghai", "label": "上海"},
                ]},
                {"key": "threshold", "label": "阈值", "type": "slider", "min": 0, "max": 100, "step": 5, "default": 40},
                {"key": "showDetails", "label": "显示详情", "type": "switch", "default": True},
            ],
            "refresh": {"action": "refresh-data", "interval_seconds": 900, "payload": {"units": "metric"}},
            "blocks": [
                {"type": "metric", "label": "温度", "value": "{{temperature}}°", "unit": "C", "size": "lg"},
                {"type": "progress", "label": "进度", "value": "{{progress}}"},
                {"type": "time", "label": "更新", "format": "datetime"},
                {"type": "badge", "text": "{{city}}", "tone": "info"},
                {"type": "rows", "items": [{"label": "天气", "value": "{{condition}}", "emphasis": True}]},
                {"type": "columns", "blocks": [{"type": "text", "text": "左"}, {"type": "text", "text": "右"}]},
            ],
        }
        package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.dashboard-widget",
                permissions=["ui.widgets"],
                contributes={"widgets": [descriptor]},
            ),
            name="dashboard-widget.ltp",
        )

        result = self.manager.install_package(package)

        self.assertEqual(result["status"], "installed")
        widget = result["manifest"]["contributes"]["widgets"][0]
        self.assertEqual(widget["settings"][0]["options"][0]["value"], "beijing")
        self.assertEqual(widget["refresh"]["interval_seconds"], 900)
        self.assertEqual(len(widget["blocks"]), 6)

    def test_widget_settings_reject_invalid_descriptors(self) -> None:
        cases = [
            [{"key": "bad key!", "label": "x", "type": "text"}],
            [{"key": "a", "label": "x", "type": "unknown"}],
            [{"key": "a", "label": "", "type": "text"}],
            [{"key": "a", "label": "x", "type": "select"}],
            [{"key": "a", "label": "x", "type": "select", "options": [{"value": "b", "label": "B"}], "default": "missing"}],
            [{"key": "a", "label": "x", "type": "slider", "min": 10, "max": 1}],
            [{"key": "a", "label": "x", "type": "color", "default": "red"}],
        ]
        for index, settings in enumerate(cases):
            with self.subTest(settings=settings):
                package = make_package(
                    self.packages_dir,
                    manifest(
                        id="com.example.bad-widget-settings",
                        permissions=["ui.widgets"],
                        contributes={"widgets": [{"id": "w", "label": "W", "settings": settings}]},
                    ),
                    name=f"bad-widget-settings-{index}.ltp",
                )
                self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_widget_refresh_bounds_and_action_reference(self) -> None:
        module = """
def setup(context):
    context.register_action("refresh-data", lambda payload: {"data": {"temperature": 24}})
"""
        for index, refresh in enumerate([
            {"action": "refresh-data", "interval_seconds": 5},
            {"action": "refresh-data", "interval_seconds": 100000},
        ]):
            with self.subTest(refresh=refresh):
                package = make_package(
                    self.packages_dir,
                    manifest(
                        id="com.example.refresh-widget",
                        permissions=["ui.widgets"],
                        contributes={"widgets": [{"id": "w", "label": "W", "refresh": refresh}]},
                    ),
                    module=module,
                    name=f"refresh-widget-{index}.ltp",
                )
                self.assertEqual(self.manager.install_package(package)["status"], "error")

        missing = self.install(
            plugin_manifest=manifest(
                id="com.example.refresh-widget-missing",
                permissions=["ui.widgets"],
                contributes={"widgets": [{"id": "w", "label": "W", "refresh": {"action": "missing-action", "interval_seconds": 60}}]},
            ),
            module=module,
            name="refresh-widget-missing.ltp",
        )
        self.assertEqual(missing["status"], "installed")
        self.assertEqual(self.manager.set_enabled("com.example.refresh-widget-missing", True)["status"], "error")

        accepted_package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.refresh-widget-ok",
                permissions=["ui.widgets"],
                contributes={"widgets": [{"id": "w", "label": "W", "refresh": {"action": "refresh-data", "interval_seconds": 120}}]},
            ),
            module=module,
            name="refresh-widget-ok.ltp",
        )
        accepted = self.manager.install_package(accepted_package)
        self.assertEqual(accepted["status"], "installed")
        self.assertEqual(self.manager.set_enabled("com.example.refresh-widget-ok", True)["status"], "started")

    def test_alert_table_form_and_styled_button_blocks_validate(self) -> None:
        module = """
def setup(context):
    context.register_action("increment", lambda payload: {"ok": True})
"""
        plugin_manifest = manifest(
            permissions=["ui.pages", "ui.overlay", "ui.home_cards", "ui.widgets"],
            contributes={
                "pages": [{
                    "id": "page",
                    "label": "Page",
                    "route": "/plugins/com.example.sample",
                    "blocks": [
                        {"type": "alert", "title": "提示", "text": "Hello", "tone": "warning"},
                        {
                            "type": "table",
                            "caption": "Data",
                            "columns": [
                                {"key": "name", "label": "名称"},
                                {"key": "value", "label": "值", "align": "right"},
                            ],
                            "rows": [
                                {"name": "a", "value": 1},
                                {"name": "b", "value": "{{x}}"},
                            ],
                        },
                        {
                            "type": "form",
                            "title": "Update",
                            "action": "increment",
                            "submitLabel": "保存",
                            "successMessage": "已保存",
                            "payload": {"source": "form"},
                            "resetOnSuccess": True,
                            "fields": [
                                {"key": "step", "label": "步长", "type": "number", "default": 1, "min": 1, "max": 10, "required": True},
                                {"key": "note", "label": "备注", "type": "text", "required": True},
                                {"key": "enabled", "label": "启用", "type": "switch", "default": True},
                            ],
                        },
                        {
                            "type": "button",
                            "label": "Run",
                            "action": "increment",
                            "variant": "danger-soft",
                            "size": "sm",
                            "fullWidth": True,
                        },
                    ],
                }],
                "overlays": [{
                    "id": "notice",
                    "label": "Notice",
                    "blocks": [{"type": "alert", "text": "Overlay"}],
                }],
                "home_cards": [{
                    "id": "card",
                    "label": "Card",
                    "blocks": [{"type": "table", "columns": [{"key": "a", "label": "A"}], "rows": []}],
                }],
                "widgets": [{
                    "id": "widget",
                    "label": "Widget",
                    "blocks": [
                        {"type": "alert", "text": "Widget"},
                        {"type": "table", "columns": [{"key": "a", "label": "A"}], "rows": [{"a": True}]},
                    ],
                }],
            },
        )
        self.install(plugin_manifest=plugin_manifest, module=module)

        enabled = self.manager.set_enabled("com.example.sample", True)

        self.assertEqual(enabled["status"], "started")
        blocks = enabled["contributions"]["pages"][0]["blocks"]
        self.assertEqual(blocks[0]["tone"], "warning")
        self.assertEqual(blocks[1]["columns"][1]["align"], "right")
        self.assertEqual(blocks[1]["rows"][1]["value"], "{{x}}")
        form = blocks[2]
        self.assertEqual(form["action"], "increment")
        self.assertEqual(form["fields"][0]["required"], True)
        self.assertEqual(form["fields"][2]["type"], "switch")
        self.assertEqual(blocks[3]["variant"], "danger-soft")
        self.assertEqual(blocks[3]["size"], "sm")
        self.assertTrue(blocks[3]["fullWidth"])
        self.assertEqual(len(enabled["contributions"]["widgets"][0]["blocks"]), 2)

    def test_new_blocks_reject_invalid_shapes(self) -> None:
        cases = [
            [{"type": "alert", "text": " "}],
            [{"type": "alert", "text": "ok", "tone": "critical"}],
            [{"type": "table", "columns": [], "rows": []}],
            [
                {"type": "table", "columns": [
                    {"key": "a", "label": "A"},
                    {"key": "a", "label": "B"},
                ], "rows": []},
            ],
            [
                {"type": "table", "columns": [{"key": "a", "label": "A"}], "rows": [{"unknown": 1}]},
            ],
            [
                {"type": "table", "columns": [{"key": "a", "label": "A"}], "rows": [{"a": ["nested"]}]},
            ],
            [{"type": "form", "action": "increment", "fields": []}],
            [
                {"type": "form", "action": "increment", "payload": [],
                 "fields": [{"key": "a", "label": "A", "type": "text"}]},
            ],
            [
                {"type": "form", "action": "increment",
                 "fields": [{"key": "a", "label": "A", "type": "text", "required": "yes"}]},
            ],
            [{"type": "button", "label": "Run", "action": "increment", "variant": "link"}],
            [{"type": "button", "label": "Run", "action": "increment", "fullWidth": "yes"}],
        ]
        for index, blocks in enumerate(cases):
            with self.subTest(blocks=blocks):
                package = make_package(
                    self.packages_dir,
                    manifest(
                        id="com.example.bad-new-blocks",
                        permissions=["ui.pages"],
                        contributes={
                            "pages": [{
                                "id": "page",
                                "label": "Page",
                                "route": "/plugins/com.example.bad-new-blocks",
                                "blocks": blocks,
                            }],
                        },
                    ),
                    name=f"bad-new-blocks-{index}.ltp",
                )
                self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_widget_blocks_reject_form_actions_and_missing_form_action(self) -> None:
        widget_package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.form-widget",
                permissions=["ui.widgets"],
                contributes={
                    "widgets": [{
                        "id": "form-widget",
                        "label": "Form Widget",
                        "blocks": [{
                            "type": "form",
                            "action": "save",
                            "fields": [{"key": "a", "label": "A", "type": "text"}],
                        }],
                    }],
                },
            ),
            name="form-widget.ltp",
        )
        self.assertEqual(self.manager.install_package(widget_package)["status"], "error")

        missing_package = make_package(
            self.packages_dir,
            manifest(
                id="com.example.missing-form-action",
                permissions=["ui.pages"],
                contributes={
                    "pages": [{
                        "id": "page",
                        "label": "Page",
                        "route": "/plugins/com.example.missing-form-action",
                        "blocks": [{
                            "type": "form",
                            "action": "missing-action",
                            "fields": [{"key": "a", "label": "A", "type": "text"}],
                        }],
                    }],
                },
            ),
            name="missing-form-action.ltp",
        )
        installed = self.manager.install_package(missing_package)
        self.assertEqual(installed["status"], "installed")
        enabled = self.manager.set_enabled("com.example.missing-form-action", True)
        self.assertEqual(enabled["status"], "error")
        self.assertIn("Unknown action reference", str(enabled["error"]))

    def test_widget_blocks_reject_invalid_new_block_shapes(self) -> None:
        cases = [
            [{"type": "metric", "value": ""}],
            [{"type": "progress", "value": 250}],
            [{"type": "badge", "text": ""}],
            [{"type": "rows", "items": [{"label": "a"}]}],
            [{"type": "columns", "blocks": [{"type": "text", "text": "x"} for _ in range(7)]}],
        ]
        for index, blocks in enumerate(cases):
            with self.subTest(blocks=blocks):
                package = make_package(
                    self.packages_dir,
                    manifest(
                        id="com.example.bad-widget-blocks",
                        permissions=["ui.widgets"],
                        contributes={"widgets": [{"id": "w", "label": "W", "blocks": blocks}]},
                    ),
                    name=f"bad-widget-blocks-{index}.ltp",
                )
                self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_upgrade_rules_and_removal(self) -> None:
        self.install()
        lower = make_package(
            self.packages_dir,
            manifest(version="0.9.0"),
            name="lower.ltp",
        )
        self.assertEqual(self.manager.install_package(lower)["status"], "error")
        self.assertEqual(self.manager.install_package(lower, allow_downgrade=True)["manifest"]["version"], "0.9.0")

        self.manager.set_enabled("com.example.sample", True)
        self.assertEqual(self.manager.install_package(lower)["status"], "error")
        self.assertEqual(self.manager.remove("com.example.sample")["status"], "error")
        self.manager.set_enabled("com.example.sample", False)
        removed = self.manager.remove("com.example.sample")

        self.assertEqual(removed["status"], "removed")
        self.assertFalse((self.data_dir / "plugins" / "com.example.sample").exists())
        self.assertEqual(self.manager.list_plugins()["plugins"], [])

    def test_install_metadata_and_safe_update_preserves_plugin_storage(self) -> None:
        installed = self.install(plugin_manifest=manifest(permissions=["ui.buttons"]))
        self.assertEqual(installed["change"], "installed")
        self.assertEqual(installed["permission_changes"], {"added": ["ui.buttons"], "removed": []})
        self.assertIsNotNone(installed["installed_at"])
        self.assertEqual(installed["updated_at"], installed["installed_at"])
        self.assertGreater(installed["installed_size_bytes"], 0)

        plugin_id = str(installed["id"])
        data_file = self.data_dir / "plugin_data" / plugin_id / "data.txt"
        config_dir = self.config_dir / "plugins" / plugin_id
        cache_file = self.cache_dir / "plugins" / plugin_id / "cache.bin"
        data_file.parent.mkdir(parents=True, exist_ok=True)
        config_dir.mkdir(parents=True, exist_ok=True)
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        data_file.write_text("keep", encoding="utf-8")
        (config_dir / "settings.json").write_text('{"saved": true}', encoding="utf-8")
        cache_file.write_bytes(b"cache")

        updated_manifest = manifest(version="1.1.0", permissions=["ui.buttons", "ui.overlay"])
        update_package = make_package(
            self.packages_dir,
            updated_manifest,
            "def setup(context):\n    context.register_action('ok', lambda payload: 'ok')\n",
            name="update.ltp",
        )
        updated = self.manager.install_package(update_package, expected_id=plugin_id)

        self.assertEqual(updated["status"], "installed")
        self.assertEqual(updated["change"], "updated")
        self.assertEqual(updated["previous_version"], "1.0.0")
        self.assertEqual(updated["permission_changes"], {"added": ["ui.overlay"], "removed": []})
        self.assertEqual(updated["installed_at"], installed["installed_at"])
        self.assertGreaterEqual(updated["updated_at"], installed["updated_at"])
        self.assertEqual(data_file.read_text(encoding="utf-8"), "keep")
        self.assertEqual((config_dir / "settings.json").read_text(encoding="utf-8"), '{"saved": true}')
        self.assertEqual(cache_file.read_bytes(), b"cache")
        listed = self.manager.list_plugins()
        self.assertEqual(listed["summary"]["total"], 1)
        self.assertEqual(listed["summary"]["disabled"], 1)
        self.assertEqual(listed["plugins"][0]["manifest"]["version"], "1.1.0")

        other_package = make_package(
            self.packages_dir,
            manifest(id="com.example.other"),
            name="other.ltp",
        )
        mismatch = self.manager.install_package(other_package, expected_id=plugin_id)
        self.assertEqual(mismatch["status"], "error")
        self.assertIn("does not match", str(mismatch["error"]))
        missing_package = make_package(
            self.packages_dir,
            manifest(id="com.example.missing"),
            name="missing.ltp",
        )
        missing = self.manager.install_package(missing_package, expected_id="com.example.missing")
        self.assertEqual(missing["status"], "error")
        self.assertIn("not installed", str(missing["error"]))

    def test_settings_logs_debug_snapshot_error_reports_and_context_revocation(self) -> None:
        module = """
import builtins
def setup(context):
    builtins._ltp_context = context
    context.logger.info("hello %s", "world")
    context.logger.warning("warn line")
    context.set_setting("profile.theme", "dark")
    context.set_setting("profile.accent", "blue")
    context.register_action("boom", lambda payload: (_ for _ in ()).throw(ValueError("bad action")))
"""
        self.install(module=module)
        enabled = self.manager.set_enabled("com.example.sample", True)
        self.assertEqual(enabled["status"], "started")
        context = builtins._ltp_context
        try:
            self.assertEqual(context.api_version, PLUGIN_API_VERSION)
            self.assertEqual(context.list_settings(), {"profile": {"theme": "dark", "accent": "blue"}})
            self.assertTrue(context.delete_setting("profile.accent"))
            self.assertFalse(context.delete_setting("profile.missing"))
            self.assertEqual(context.list_settings(), {"profile": {"theme": "dark"}})

            logs = self.manager.get_logs("com.example.sample", limit=50)["logs"]
            messages = [entry["message"] for entry in logs]
            self.assertIn("hello world", messages)
            self.assertIn("warn line", messages)
            warnings = self.manager.get_logs("com.example.sample", level="warning")["logs"]
            self.assertTrue(warnings)
            self.assertTrue(all(entry["level"] == "WARNING" for entry in warnings))

            data_file = self.data_dir / "plugin_data" / "com.example.sample" / "blob.bin"
            data_file.parent.mkdir(parents=True, exist_ok=True)
            data_file.write_bytes(b"12345")
            cache_dir = self.cache_dir / "plugins" / "com.example.sample"
            cache_dir.mkdir(parents=True, exist_ok=True)
            (cache_dir / "cache.bin").write_bytes(b"abc")

            invoke = self.manager.invoke("com.example.sample", "boom")
            self.assertEqual(invoke["status"], "error")
            self.assertIn("bad action", invoke["error"])
            snapshot = self.manager.get_debug_snapshot("com.example.sample")
            self.assertEqual(snapshot["plugin"]["id"], "com.example.sample")
            self.assertEqual(snapshot["settings"], {"profile": {"theme": "dark"}})
            self.assertIsNone(snapshot["settings_error"])
            self.assertEqual(snapshot["storage"]["data"], {"bytes": 5, "files": 1, "truncated": False})
            self.assertGreaterEqual(snapshot["storage"]["config"]["files"], 1)
            self.assertEqual(snapshot["storage"]["cache"]["bytes"], 3)
            self.assertTrue(snapshot["error_reports"])
            latest = snapshot["error_reports"][0]
            self.assertEqual(latest["phase"], "action")
            self.assertEqual(latest["exception_type"], "ValueError")
            self.assertIn("bad action", latest["message"])
            self.assertIn("Traceback", latest["traceback"])
            self.assertEqual(latest["context"], {"action": "boom"})
            self.assertTrue(snapshot["plugin"]["last_error_at"])

            settings_path = self.config_dir / "plugins" / "com.example.sample" / "settings.json"
            settings_path.write_text("{not-json", encoding="utf-8")
            broken = self.manager.get_debug_snapshot("com.example.sample")
            self.assertIsNone(broken["settings"])
            self.assertTrue(broken["settings_error"])

            self.manager.set_enabled("com.example.sample", False)
            with self.assertRaises(PluginError):
                context.get_setting("profile.theme")
            with self.assertRaises(PluginError):
                context.set_setting("profile.theme", "light")
            with self.assertRaises(PluginError):
                context.list_settings()
            with self.assertRaises(PluginError):
                context.delete_setting("profile.theme")
            with self.assertRaises(PluginError):
                context.register_action("late", lambda payload: None)

            cleared = self.manager.clear_logs("com.example.sample")
            self.assertEqual(cleared["logs"], [])
            self.assertEqual(self.manager.get_logs("com.example.sample")["logs"], [])
        finally:
            builtins.__dict__.pop("_ltp_context", None)

    def test_lifecycle_and_event_errors_create_structured_reports(self) -> None:
        self.install(
            plugin_manifest=manifest(id="com.example.broken"),
            module="def setup(context):\n    raise RuntimeError('broken setup')\n",
            name="broken.ltp",
        )
        failed = self.manager.set_enabled("com.example.broken", True)
        self.assertEqual(failed["status"], "error")
        snapshot = self.manager.get_debug_snapshot("com.example.broken")
        self.assertTrue(snapshot["error_reports"])
        report = snapshot["error_reports"][0]
        self.assertEqual(report["phase"], "enable")
        self.assertIn("broken setup", report["message"])
        self.assertIn("Traceback", report["traceback"])

        good_module = """
def setup(context):
    context.subscribe_event('test-event', lambda payload: context.set_setting('event', payload))
"""
        bad_module = """
def setup(context):
    def fail(payload):
        raise RuntimeError('event boom')
    context.subscribe_event('test-event', fail)
"""
        self.install(plugin_manifest=manifest(id="com.example.good"), module=good_module, name="good.ltp")
        self.install(
            plugin_manifest=manifest(id="com.example.bad-event"),
            module=bad_module,
            name="bad-event.ltp",
        )
        self.manager.set_enabled("com.example.good", True)
        self.manager.set_enabled("com.example.bad-event", True)

        result = self.manager.publish_event("test-event", {"x": 1})

        self.assertEqual(result["delivered"], 1)
        self.assertTrue(any("event boom" in error for error in result["errors"]))
        good_settings = json.loads(
            (self.config_dir / "plugins" / "com.example.good" / "settings.json").read_text(encoding="utf-8")
        )
        self.assertEqual(good_settings, {"event": {"x": 1}})
        bad_snapshot = self.manager.get_debug_snapshot("com.example.bad-event")
        event_report = next(report for report in bad_snapshot["error_reports"] if report["phase"] == "event")
        self.assertIn("event boom", event_report["message"])
        self.assertEqual(event_report["context"], {"event": "test-event"})

    def test_schema_v2_metadata_and_privacy_are_normalized(self) -> None:
        metadata = {
            "name": "Rich Plugin",
            "summary": "Rich metadata example",
            "description": "Detailed description with **markdown**.",
            "author": {
                "name": "Example Author",
                "url": "https://example.com/author",
                "email": "author@example.com",
            },
            "license": "MIT",
            "links": {
                "homepage": "https://example.com/plugin",
                "repository": "https://github.com/example/plugin",
                "issues": "https://github.com/example/plugin/issues",
            },
            "tags": ["示例", "工具"],
            "icon": "assets/icon.png",
            "screenshots": ["assets/shot.png"],
            "release_notes": "Initial release",
            "privacy": {
                "summary": "Stores local settings and optionally fetches weather data.",
                "collects_personal_data": False,
                "collects_usage_data": False,
                "shares_data_with_third_parties": True,
                "network_access": True,
                "local_data": [
                    {"name": "Plugin settings", "purpose": "Remember user choices", "location": "settings"},
                    {"name": "Cached forecasts", "purpose": "Reduce repeated requests", "location": "cache"},
                ],
                "network_destinations": [
                    {"destination": "https://api.example.com/weather", "purpose": "Fetch weather forecast"},
                ],
                "third_parties": [
                    {
                        "name": "Example Weather",
                        "url": "https://weather.example.com/privacy",
                        "purpose": "Weather data provider",
                    }
                ],
                "policy_url": "https://example.com/privacy",
                "last_updated": "2026-12-25",
            },
        }
        plugin_manifest = {
            "schema_version": 2,
            "id": "com.example.rich",
            "version": "1.0.0",
            "entrypoint": "module.py:setup",
            "metadata": metadata,
            "permissions": [],
            "contributes": {},
        }
        package = make_package(
            self.packages_dir,
            plugin_manifest,
            entries={"assets/icon.png": PNG, "assets/shot.png": PNG},
            name="rich.ltp",
        )

        installed = self.manager.install_package(package)

        self.assertEqual(installed["status"], "installed")
        manifest = installed["manifest"]
        self.assertEqual(manifest["schema_version"], 2)
        self.assertNotIn("name", manifest)
        rich = manifest["metadata"]
        self.assertEqual(rich["name"], "Rich Plugin")
        self.assertEqual(rich["author"]["name"], "Example Author")
        self.assertEqual(rich["author"]["email"], "author@example.com")
        self.assertEqual(rich["links"]["repository"], "https://github.com/example/plugin")
        self.assertEqual(rich["tags"], ["示例", "工具"])
        self.assertEqual(rich["icon"], "assets/icon.png")
        self.assertEqual(rich["screenshots"], ["assets/shot.png"])
        privacy = rich["privacy"]
        self.assertTrue(privacy["declared"])
        self.assertEqual(privacy["local_data"][0]["location"], "settings")
        self.assertEqual(privacy["network_destinations"][0]["destination"], "https://api.example.com/weather")
        self.assertEqual(privacy["third_parties"][0]["name"], "Example Weather")
        self.assertEqual(privacy["last_updated"], "2026-12-25")

    def test_schema_v1_manifest_is_normalized_to_v2_without_privacy_declaration(self) -> None:
        installed = self.install()

        manifest = installed["manifest"]
        self.assertEqual(manifest["schema_version"], 2)
        self.assertEqual(manifest["metadata"]["name"], "Sample")
        self.assertEqual(manifest["metadata"]["author"], {"name": "Tests"})
        self.assertEqual(manifest["metadata"]["description"], "Test plugin")
        self.assertEqual(manifest["metadata"]["license"], "")
        self.assertEqual(manifest["metadata"]["tags"], [])
        privacy = manifest["metadata"]["privacy"]
        self.assertFalse(privacy["declared"])
        self.assertIsNone(privacy["collects_personal_data"])
        self.assertIsNone(privacy["collects_usage_data"])
        self.assertIsNone(privacy["shares_data_with_third_parties"])
        self.assertIsNone(privacy["network_access"])
        self.assertIn("schema_version 1", privacy["summary"])

    def test_schema_v2_rejects_incomplete_or_inconsistent_metadata(self) -> None:
        base_metadata = {
            "name": "Plugin",
            "summary": "Summary",
            "description": "Description",
            "author": {"name": "Author"},
            "license": "MIT",
            "privacy": {
                "summary": "No data collection.",
                "collects_personal_data": False,
                "collects_usage_data": False,
                "shares_data_with_third_parties": False,
                "network_access": False,
            },
        }

        def with_privacy(**updates: object) -> dict[str, object]:
            return {**base_metadata, "privacy": {**base_metadata["privacy"], **updates}}

        invalid_manifests = [
            {"schema_version": 2, "id": "com.example.invalid-metadata", "version": "1.0.0",
             "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.invalid-field", "version": "1.0.0",
             "name": "Legacy field on v2", "metadata": base_metadata, "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.invalid-privacy", "version": "1.0.0",
             "metadata": {**base_metadata, "privacy": {**base_metadata["privacy"], "collects_personal_data": 0}},
             "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.missing-network", "version": "1.0.0",
             "metadata": with_privacy(network_access=True), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.spurious-network", "version": "1.0.0",
             "metadata": with_privacy(
                 network_access=False,
                 network_destinations=[{"destination": "https://example.com", "purpose": "Fetch"}],
             ), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.missing-sharing", "version": "1.0.0",
             "metadata": with_privacy(shares_data_with_third_parties=True), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.spurious-sharing", "version": "1.0.0",
             "metadata": with_privacy(
                 shares_data_with_third_parties=False,
                 third_parties=[{"name": "Third", "purpose": "Processing"}],
             ), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.bad-policy-url", "version": "1.0.0",
             "metadata": with_privacy(policy_url="javascript:alert(1)"), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.bad-date", "version": "1.0.0",
             "metadata": with_privacy(last_updated="2026-13-40"), "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.bad-tags", "version": "1.0.0",
             "metadata": {**base_metadata, "tags": ["dup", "dup"]}, "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.missing-icon", "version": "1.0.0",
             "metadata": {**base_metadata, "icon": "assets/missing.png"}, "permissions": [], "contributes": {}},
            {"schema_version": 2, "id": "com.example.bad-author-url", "version": "1.0.0",
             "metadata": {**base_metadata, "author": {"name": "Author", "url": "ftp://example.com"}},
             "permissions": [], "contributes": {}},
        ]
        for index, plugin_manifest in enumerate(invalid_manifests):
            with self.subTest(manifest=plugin_manifest):
                package = make_package(self.packages_dir, plugin_manifest, name=f"invalid-v2-{index}.ltp")
                self.assertEqual(self.manager.install_package(package)["status"], "error")

    def test_announcement_provider_requires_permission_and_registered_action(self) -> None:
        contribute = {
            "announcements": [
                {"id": "feed", "label": "Plugin announcements", "action": "list-notices"}
            ]
        }
        without_permission = make_package(
            self.packages_dir,
            manifest(id="com.example.announcement-noperm", contributes=contribute),
            name="announcement-noperm.ltp",
        )
        self.assertEqual(self.manager.install_package(without_permission)["status"], "error")

        missing_action = make_package(
            self.packages_dir,
            manifest(
                id="com.example.announcement-missing",
                permissions=["ui.announcements"],
                contributes=contribute,
            ),
            name="announcement-missing.ltp",
        )
        installed = self.manager.install_package(missing_action)
        self.assertEqual(installed["status"], "installed")
        failed = self.manager.set_enabled("com.example.announcement-missing", True)
        self.assertEqual(failed["status"], "error")
        self.assertIn("Unknown action reference", str(failed["error"]))

        valid_manifest = manifest(
            id="com.example.announcement-ok",
            permissions=["ui.announcements"],
            contributes=contribute,
        )
        valid_package = make_package(
            self.packages_dir,
            valid_manifest,
            "def setup(context):\n    context.register_action('list-notices', lambda payload: [])\n",
            name="announcement-ok.ltp",
        )
        self.assertEqual(self.manager.install_package(valid_package)["status"], "installed")
        started = self.manager.set_enabled("com.example.announcement-ok", True)
        self.assertEqual(started["status"], "started")
        self.assertEqual(started["contributions"]["announcements"][0]["action"], "list-notices")


if __name__ == "__main__":
    unittest.main()
