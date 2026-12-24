from __future__ import annotations

import html
import json
import unittest
from unittest.mock import Mock

from backend.services.bing_images import BingImageService


def _result_html(payload: dict) -> str:
    encoded = html.escape(json.dumps(payload, ensure_ascii=False), quote=True)
    return (
        '<div class="dgControl">'
        f'<a class="iusc" style="height:180px;width:279px" m="{encoded}">'
        '<img class="mimg" src="https://example.com/cover.jpg"></a>'
        "</div>"
    )


def _payload(**overrides: object) -> dict:
    payload = {
        "md5": "cffbbaadabdb1a1a5b51b73f8601d5d6",
        "murl": "https://c.53326.com/d/file/lan20221010/btsox2ivzc3.jpg",
        "turl": "https://ts1.mm.bing.net/th?id=OIP.z_u6ravbGhpbUbc_hgHV1gHaEK&pid=15.1",
        "purl": "https://www.bizhi888.com/4kfengjing/40699.html",
        "t": "阿尔卑斯山风景4k高清壁纸",
    }
    payload.update(overrides)
    return payload


class BingImageServiceTests(unittest.TestCase):
    def test_parse_results_reads_escaped_result_json(self) -> None:
        page = _result_html(_payload())

        result = BingImageService._parse_results(page, limit=30)

        self.assertEqual(len(result), 1)
        item = result[0]
        self.assertEqual(item["id"], "bingimg:cffbbaadabdb1a1a5b51b73f8601d5d6")
        self.assertEqual(item["url"], "https://c.53326.com/d/file/lan20221010/btsox2ivzc3.jpg")
        self.assertEqual(
            item["preview_url"],
            "https://ts1.mm.bing.net/th?id=OIP.z_u6ravbGhpbUbc_hgHV1gHaEK&pid=15.1",
        )
        self.assertEqual(item["source_page_url"], "https://www.bizhi888.com/4kfengjing/40699.html")
        self.assertEqual(item["title"], "阿尔卑斯山风景4k高清壁纸")
        self.assertEqual(item["filename"], "bing-cffbbaadabdb1a1a5b51b73f8601d5d6.jpg")

    def test_parse_results_skips_duplicates_invalid_urls_and_respects_limit(self) -> None:
        page = "".join(
            [
                _result_html(_payload(murl="javascript:alert(1)")),
                _result_html(_payload()),
                _result_html(_payload()),
                _result_html(_payload(md5="other", murl="https://example.com/b.png", turl="")),
                _result_html(_payload(md5="third", murl="https://example.com/c.webp")),
            ]
        )

        result = BingImageService._parse_results(page, limit=2)

        self.assertEqual([item["id"] for item in result], [
            "bingimg:cffbbaadabdb1a1a5b51b73f8601d5d6",
            "bingimg:other",
        ])
        self.assertEqual(result[1]["preview_url"], "https://example.com/b.png")
        self.assertEqual(result[1]["content_type"], "image/png")

    def test_search_uses_first_offset_and_count(self) -> None:
        response = Mock()
        response.status_code = 200
        response.text = _result_html(_payload())
        session = Mock()
        session.get.return_value = response

        result = BingImageService(session=session).search("风景壁纸", page=2, per_page=60)

        self.assertEqual(len(result), 1)
        _, kwargs = session.get.call_args
        self.assertEqual(kwargs["params"]["q"], "风景壁纸")
        self.assertEqual(kwargs["params"]["first"], 35)
        self.assertEqual(kwargs["params"]["count"], 35)
        self.assertEqual(kwargs["params"]["mmasync"], "1")

    def test_search_returns_empty_when_page_has_no_result_cards(self) -> None:
        response = Mock()
        response.status_code = 200
        response.text = "<div>no results</div>"
        session = Mock()
        session.get.return_value = response

        self.assertEqual(BingImageService(session=session).search("nothing"), [])

    def test_search_raises_friendly_error_when_rate_limited(self) -> None:
        response = Mock()
        response.status_code = 429
        session = Mock()
        session.get.return_value = response

        with self.assertRaisesRegex(RuntimeError, "频繁"):
            BingImageService(session=session).search("风景")


if __name__ == "__main__":
    unittest.main()
