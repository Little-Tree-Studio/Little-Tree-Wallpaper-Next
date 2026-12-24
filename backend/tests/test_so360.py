from __future__ import annotations

import unittest
from unittest.mock import Mock

from backend.services.so360 import So360ImageService


def _item(**overrides: object) -> dict:
    item = {
        "id": "26f603791a60a32ae04f7ccf38e487ad",
        "img": "http://p0.so.qhimg.com/t0436c2a2a5ba3cd14b.jpg",
        "thumb": "https://p1.ssl.qhimgs1.com/t0436c2a2a5ba3cd14b.jpg",
        "_thumb": "https://p1.ssl.qhimgs1.com/sdr/_240_/t0436c2a2a5ba3cd14b.jpg",
        "title": "唯美风景高清壁纸",
        "width": "3072",
        "height": "1536",
    }
    item.update(overrides)
    return item


class So360ImageServiceTests(unittest.TestCase):
    def test_parse_results_maps_original_preview_and_metadata(self) -> None:
        result = So360ImageService._parse_results([_item()], limit=30)

        self.assertEqual(len(result), 1)
        item = result[0]
        self.assertEqual(item["id"], "so360:26f603791a60a32ae04f7ccf38e487ad")
        self.assertEqual(item["url"], "http://p0.so.qhimg.com/t0436c2a2a5ba3cd14b.jpg")
        self.assertEqual(item["preview_url"], "https://p1.ssl.qhimgs1.com/sdr/_240_/t0436c2a2a5ba3cd14b.jpg")
        self.assertEqual(item["title"], "唯美风景高清壁纸")
        self.assertEqual(item["width"], 3072)
        self.assertEqual(item["height"], 1536)
        self.assertEqual(item["filename"], "so360-26f603791a60a32ae04f7ccf38e487ad.jpg")

    def test_parse_results_skips_invalid_and_duplicate_entries(self) -> None:
        items = [
            _item(img="javascript:alert(1)"),
            _item(id="dup"),
            _item(id="dup", img="https://example.com/other.jpg"),
            _item(id="ok", img="https://example.com/a.png"),
        ]

        result = So360ImageService._parse_results(items, limit=30)

        self.assertEqual([item["id"] for item in result], ["so360:dup", "so360:ok"])
        self.assertEqual(result[1]["content_type"], "image/png")
        self.assertEqual(result[1]["filename"], "so360-ok.png")

    def test_parse_results_respects_limit_and_falls_back_to_original_preview(self) -> None:
        items = [_item(id=str(index), _thumb="", thumb="") for index in range(5)]

        result = So360ImageService._parse_results(items, limit=2)

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0]["preview_url"], result[0]["url"])

    def test_parse_results_pins_thumbnail_shard_to_reliable_host(self) -> None:
        item = _item(
            _thumb="https://p5.ssl.qhimgs1.com/sdr/_240_/t048c38ace36a1b93b5.jpg",
            thumb="https://p5.ssl.qhimgs1.com/t048c38ace36a1b93b5.jpg",
        )

        result = So360ImageService._parse_results([item], limit=30)

        self.assertEqual(
            result[0]["preview_url"],
            "https://p1.ssl.qhimgs1.com/sdr/_240_/t048c38ace36a1b93b5.jpg",
        )

    def test_search_uses_page_offset_and_clamps_page_size(self) -> None:
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"list": [_item()]}
        session = Mock()
        session.get.return_value = response

        result = So360ImageService(session=session).search("风景壁纸", page=3, per_page=100)

        self.assertEqual(len(result), 1)
        _, kwargs = session.get.call_args
        self.assertEqual(kwargs["params"], {"q": "风景壁纸", "sn": 60, "pn": 30})

    def test_search_returns_empty_without_requesting_for_blank_query(self) -> None:
        session = Mock()

        self.assertEqual(So360ImageService(session=session).search("   "), [])
        session.get.assert_not_called()

    def test_search_raises_friendly_error_when_rate_limited(self) -> None:
        response = Mock()
        response.status_code = 429
        session = Mock()
        session.get.return_value = response

        with self.assertRaisesRegex(RuntimeError, "频繁"):
            So360ImageService(session=session).search("风景")


if __name__ == "__main__":
    unittest.main()
