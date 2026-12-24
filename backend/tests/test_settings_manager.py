from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from backend.settings_manager import DEFAULT_PIXIV_IMAGE_PROXY, POLLINATIONS_PROVIDER_ID, SettingsStore


class SettingsStoreMigrationTests(unittest.TestCase):
    def test_new_runtime_preferences_receive_defaults(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            store = SettingsStore(Path(directory) / "config.json")

            self.assertEqual(store.get("im.mirror_preference"), "auto")
            self.assertTrue(store.get("im.auto_health_check"))
            self.assertEqual(store.get("download.timeout_seconds"), 120)
            self.assertEqual(store.get("download.concurrent_tasks"), 3)
            self.assertEqual(store.get("wallpaper.history.max_items"), 200)
            self.assertEqual(store.get("sniff.max_results"), 300)
            self.assertEqual(store.get("create.export_format"), "png")
            self.assertEqual(store.get("generate.prompt_history_limit"), 12)
            self.assertEqual(store.get("wallpaper.pixiv.image_proxy"), DEFAULT_PIXIV_IMAGE_PROXY)
            self.assertFalse(store.get("onboarding.completed"))
            self.assertEqual(store.get("onboarding.agreement_version"), "")
            self.assertTrue(store.get("ui.hide_on_close"))
            self.assertTrue(store.get("ui.minimize_to_tray"))
            self.assertFalse(store.get("ui.release_webview_on_close"))
            self.assertEqual(store.get("ui.sidebar.hidden"), [])
            self.assertFalse(store.get("startup.auto_start"))
            self.assertTrue(store.get("startup.hide_on_launch"))
            self.assertEqual(store.get("startup.page"), "/")
            self.assertEqual(store.get("wallpaper.dynamic.background.type"), "image")
            self.assertEqual(store.get("wallpaper.dynamic.widgets"), [])
            self.assertFalse(store.get("wallpaper.dynamic.static_snapshot.enabled"))
            self.assertEqual(
                store.get("wallpaper.dynamic.performance"),
                {
                    "other_application_focused": "keep_running",
                    "other_application_maximized": "keep_running",
                    "other_application_fullscreen": "keep_running",
                    "other_application_audio": "keep_running",
                    "on_battery": "keep_running",
                },
            )

    def test_invalid_dynamic_performance_action_is_reset(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({"wallpaper": {"dynamic": {"performance": {"on_battery": "destroy"}}}}),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("wallpaper.dynamic.performance.on_battery"), "keep_running")

    def test_stop_dynamic_performance_action_is_preserved(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({"wallpaper": {"dynamic": {"performance": {"on_battery": "stop"}}}}),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("wallpaper.dynamic.performance.on_battery"), "stop")

    def test_invalid_legacy_mirror_is_migrated_without_losing_custom_values(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "im": {"mirror_preference": "mirror_first"},
                    "download": {"concurrent_tasks": 6},
                    "generate": {"providers": []},
                }),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("im.mirror_preference"), "auto")
            self.assertEqual(store.get("download.concurrent_tasks"), 6)
            self.assertTrue(store.get("onboarding.completed"))
            providers = store.get("generate.providers")
            self.assertEqual(providers[0]["id"], POLLINATIONS_PROVIDER_ID)

    def test_legacy_single_model_provider_is_migrated_to_model_list(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "generate": {
                        "providers": [
                            {
                                "id": "legacy",
                                "name": "Legacy",
                                "format": "openai-compatible",
                                "endpoint": "https://api.example.com/v1",
                                "apiKey": "secret",
                                "model": "gpt-image-2",
                                "modelName": "GPT Image 2",
                            },
                        ],
                        "active_provider_id": "legacy",
                    },
                }),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            provider = store.get("generate.providers")[1]
            self.assertEqual(provider["model"], "gpt-image-2")
            self.assertEqual(provider["modelName"], "GPT Image 2")
            self.assertEqual(provider["models"], [{"id": "gpt-image-2", "name": "GPT Image 2"}])

    def test_provider_model_list_is_deduplicated_and_invalid_current_model_is_reset(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "generate": {
                        "providers": [
                            {
                                "id": "multi",
                                "name": "Multi",
                                "format": "openai-compatible",
                                "endpoint": "https://api.example.com/v1",
                                "apiKey": "secret",
                                "model": "missing-model",
                                "models": [
                                    {"id": "model-b", "name": "Model B"},
                                    {"id": "model-a", "name": "Model A"},
                                    {"id": "model-b", "name": "Duplicate"},
                                ],
                            },
                        ],
                    },
                }),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            provider = store.get("generate.providers")[1]
            self.assertEqual(provider["models"], [
                {"id": "model-b", "name": "Model B"},
                {"id": "model-a", "name": "Model A"},
            ])
            self.assertEqual(provider["model"], "model-b")
            self.assertEqual(provider["modelName"], "Model B")

    def test_builtin_provider_user_edits_survive_restart(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "generate": {
                        "providers": [
                            {
                                "id": POLLINATIONS_PROVIDER_ID,
                                "name": "Pollinations 自定义",
                                "model": "sana",
                                "models": [{"id": "flux", "name": "Flux"}, {"id": "sana", "name": "Sana"}],
                            },
                        ],
                    },
                }),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            provider = store.get("generate.providers")[0]
            self.assertEqual(provider["name"], "Pollinations 自定义")
            self.assertEqual(provider["endpoint"], "https://image.pollinations.ai/prompt")
            self.assertEqual(provider["format"], "pollinations")
            self.assertEqual(provider["model"], "sana")
            self.assertEqual(provider["models"], [{"id": "flux", "name": "Flux"}, {"id": "sana", "name": "Sana"}])

    def test_updates_mirror_defaults_and_legacy_proxy_removal(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "updates": {
                        "proxy": {
                            "enabled": True,
                            "selected_index": 2,
                            "mirrors": ["https://www.ghproxy.cn/"],
                        },
                    },
                }),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("updates.mirror"), "https://gh-proxy.org/")
            self.assertIsNone(store.get("updates.proxy"))

    def test_updates_mirror_normalization_and_direct_connection(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({
                    "updates": {"mirror": "axisnow.gh-proxy.org/"},
                }),
                encoding="utf-8",
            )
            store = SettingsStore(path)
            self.assertEqual(store.get("updates.mirror"), "https://axisnow.gh-proxy.org/")

            path.write_text(
                json.dumps({
                    "updates": {"mirror": ""},
                }),
                encoding="utf-8",
            )
            store = SettingsStore(path)
            self.assertEqual(store.get("updates.mirror"), "")

            path.write_text(
                json.dumps({
                    "updates": {"mirror": "https://evil.example/"},
                }),
                encoding="utf-8",
            )
            store = SettingsStore(path)
            self.assertEqual(store.get("updates.mirror"), "https://gh-proxy.org/")

    def test_invalid_pixiv_image_proxy_uses_yuki_default(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({"wallpaper": {"pixiv": {"image_proxy": "not-a-proxy"}}}),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("wallpaper.pixiv.image_proxy"), DEFAULT_PIXIV_IMAGE_PROXY)

    def test_official_pixiv_image_source_is_accepted(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "config.json"
            path.write_text(
                json.dumps({"wallpaper": {"pixiv": {"image_proxy": "official"}}}),
                encoding="utf-8",
            )

            store = SettingsStore(path)

            self.assertEqual(store.get("wallpaper.pixiv.image_proxy"), "official")


if __name__ == "__main__":
    unittest.main()
