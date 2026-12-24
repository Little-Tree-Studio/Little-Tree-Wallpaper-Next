from __future__ import annotations

import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

from backend.services.announcements import AnnouncementService, AnnouncementServiceError


class FakeResponse:
    def __init__(self, body: str = "", *, status: int = 200) -> None:
        self.content = body.encode("utf-8")
        self.text = body
        self.status_code = status

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def _make_service(directory: Path, now: datetime) -> AnnouncementService:
    return AnnouncementService(
        directory / "announcements.json",
        clock=lambda: now,
    )


class AnnouncementServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.now = datetime(2026, 12, 25, 12, 0, tzinfo=timezone.utc)
        self.service = _make_service(self.root, self.now)
        self.responses: dict[str, FakeResponse] = {
            "https://store.example/core/announcement/lang/index.json": FakeResponse(
                json.dumps([{"id": "zh", "name": "简体中文"}, {"id": "en", "name": "English"}])
            ),
            "https://store.example/core/announcement/lang/zh/index.json": FakeResponse(
                json.dumps([
                    {
                        "id": "20261225-01",
                        "title": "普通公告",
                        "publish_date": "2026-12-01T00:00:00Z",
                        "expiry_date": "2027-01-01T00:00:00Z",
                        "priority": "normal",
                        "action_url": "https://example.com/details",
                        "action_text": "查看详情",
                        "channel": ["stable", "beta"],
                    },
                    {
                        "id": "20261225-02",
                        "title": "重要公告",
                        "publish_date": "2026-12-20T00:00:00Z",
                        "expiry_date": "2027-01-01T00:00:00Z",
                        "priority": "high",
                        "channel": ["beta"],
                    },
                    {
                        "id": "20250101-01",
                        "title": "已过期",
                        "publish_date": "2025-01-01T00:00:00Z",
                        "expiry_date": "2026-01-01T00:00:00Z",
                        "channel": ["stable", "beta"],
                    },
                    {
                        "id": "20270101-01",
                        "title": "尚未发布",
                        "publish_date": "2027-01-01T00:00:00Z",
                        "expiry_date": "2027-02-01T00:00:00Z",
                        "channel": ["stable", "beta"],
                    },
                    {
                        "id": "20261225-03",
                        "title": "其他渠道",
                        "publish_date": "2026-12-01T00:00:00Z",
                        "expiry_date": "2027-01-01T00:00:00Z",
                        "channel": ["alpha"],
                    },
                ])
            ),
            "https://store.example/core/announcement/lang/zh/content/20261225-01.md": FakeResponse("# 普通公告\n\n正文一"),
            "https://store.example/core/announcement/lang/zh/content/20261225-02.md": FakeResponse("正文二"),
        }

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def _fake_get(self, url: str, **_kwargs: object) -> FakeResponse:
        if url not in self.responses:
            return FakeResponse("not found", status=404)
        return self.responses[url]

    def test_fetches_active_channel_filtered_repository_announcements(self) -> None:
        with patch("backend.services.announcements.requests.get", side_effect=self._fake_get):
            result = self.service.get_announcements(
                base_url="https://store.example/",
                language="zh-CN",
                channels=["stable", "beta"],
            )

        self.assertEqual(result["state"], "ok")
        self.assertEqual(result["language"], "zh")
        self.assertEqual([item["id"] for item in result["announcements"]], ["20261225-02", "20261225-01"])
        high = result["announcements"][0]
        self.assertEqual(high["priority"], "high")
        self.assertEqual(high["content_markdown"], "正文二")
        normal = result["announcements"][1]
        self.assertEqual(normal["source"], "repository")
        self.assertEqual(normal["content_markdown"], "# 普通公告\n\n正文一")
        self.assertEqual(normal["action_url"], "https://example.com/details")
        self.assertEqual(normal["action_text"], "查看详情")
        self.assertFalse(normal["dismissed"])
        self.assertEqual(normal["plugin_id"], None)

    def test_returns_warnings_when_repository_is_unavailable(self) -> None:
        with patch(
            "backend.services.announcements.requests.get",
            side_effect=RuntimeError("network down"),
        ):
            result = self.service.get_announcements(
                base_url="https://store.example/",
                language="zh-CN",
                channels=["stable"],
            )

        self.assertEqual(result["announcements"], [])
        self.assertTrue(any("network down" in warning for warning in result["warnings"]))

    def test_merges_plugin_announcements_and_filters_invalid_entries(self) -> None:
        manager = MagicMock()
        manager.list_plugins.return_value = {
            "plugins": [
                {
                    "id": "com.example.announcer",
                    "enabled": True,
                    "status": "started",
                    "error": None,
                    "manifest": {
                        "metadata": {"name": "公告插件"},
                        "contributes": {
                            "announcements": [
                                {"id": "feed", "label": "插件公告", "action": "list-notices"},
                            ]
                        },
                    },
                },
                {
                    "id": "com.example.disabled",
                    "enabled": False,
                    "status": "started",
                    "error": None,
                    "manifest": {"metadata": {"name": "未启用"}, "contributes": {"announcements": []}},
                },
            ]
        }
        manager.invoke.return_value = {
            "state": "enabled",
            "status": "ok",
            "error": None,
            "result": [
                {
                    "id": "welcome",
                    "title": "插件公告",
                    "content_markdown": "来自插件",
                    "priority": "high",
                    "action_url": "https://example.com/plugin",
                    "action_text": "打开",
                },
                {"id": "bad id", "title": "无效 ID"},
                {"id": "future", "title": "未来", "publish_date": "2027-01-01T00:00:00Z"},
                {"id": "expired", "title": "过期", "expiry_date": "2026-01-01T00:00:00Z"},
                {"id": "alpha", "title": "其他渠道", "channel": ["alpha"]},
            ],
        }
        with patch(
            "backend.services.announcements.requests.get",
            side_effect=RuntimeError("repository offline"),
        ):
            result = self.service.get_announcements(
                base_url="https://store.example/",
                language="zh-CN",
                channels=["stable", "beta"],
                plugin_manager=manager,
                force_refresh=True,
            )

        plugin_items = [item for item in result["announcements"] if item["source"] == "plugin"]
        self.assertEqual(len(plugin_items), 1)
        item = plugin_items[0]
        self.assertEqual(item["id"], "plugin:com.example.announcer:welcome")
        self.assertEqual(item["plugin_id"], "com.example.announcer")
        self.assertEqual(item["plugin_name"], "公告插件")
        self.assertEqual(item["content_markdown"], "来自插件")
        self.assertEqual(item["action_url"], "https://example.com/plugin")
        self.assertEqual(item["action_text"], "打开")
        manager.invoke.assert_called_once_with(
            "com.example.announcer",
            "list-notices",
            {
                "language": "zh",
                "channels": ["stable", "beta"],
                "now": "2026-12-25T12:00:00Z",
            },
        )
        self.assertTrue(any("repository offline" in warning for warning in result["warnings"]))

    def test_dismissals_respect_id_and_time_and_persist(self) -> None:
        with patch("backend.services.announcements.requests.get", side_effect=self._fake_get):
            self.assertEqual(
                self.service.dismiss_announcement("20261225-01")["announcement_id"],
                "20261225-01",
            )
            until = (self.now + timedelta(days=2)).isoformat().replace("+00:00", "Z")
            self.service.dismiss_announcement("20261225-02", until)

            visible = self.service.get_announcements(
                base_url="https://store.example/",
                language="zh",
                channels=["stable", "beta"],
            )
            self.assertEqual(visible["announcements"], [])
            self.assertEqual(visible["dismissed_count"], 2)

            included = self.service.get_announcements(
                base_url="https://store.example/",
                language="zh",
                channels=["stable", "beta"],
                include_dismissed=True,
            )
            self.assertEqual(len(included["announcements"]), 2)
            self.assertTrue(all(item["dismissed"] for item in included["announcements"]))
            timed = next(item for item in included["announcements"] if item["id"] == "20261225-02")
            self.assertEqual(timed["dismissed_until"], until)

        self.assertTrue((self.root / "announcements.json").is_file())

        later = self.now + timedelta(days=3)
        future_service = _make_service(self.root, later)
        with patch("backend.services.announcements.requests.get", side_effect=self._fake_get):
            later_visible = future_service.get_announcements(
                base_url="https://store.example/",
                language="zh",
                channels=["stable", "beta"],
            )
        self.assertEqual([item["id"] for item in later_visible["announcements"]], ["20261225-02"])

    def test_dismissal_rejects_invalid_id_and_past_time(self) -> None:
        with self.assertRaises(AnnouncementServiceError):
            self.service.dismiss_announcement("bad id!")
        with self.assertRaises(AnnouncementServiceError):
            self.service.dismiss_announcement("20261225-01", (self.now - timedelta(seconds=1)).isoformat())
        with self.assertRaises(AnnouncementServiceError):
            self.service.dismiss_announcement("20261225-01", "not-a-time")


if __name__ == "__main__":
    unittest.main()
