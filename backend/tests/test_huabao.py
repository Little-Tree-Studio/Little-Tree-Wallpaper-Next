from __future__ import annotations

import unittest
from unittest.mock import Mock

from backend.services.huabao import HuabaoService


def _item(**overrides: object) -> dict:
    item = {
        "id": 281457,
        "kind": 1,
        "dyna_kind": 0,
        "img_title": "清新自然护眼系列04",
        "img": "https://browser6.qhimg.com/t0165e949fb5216889d.jpg",
        "author": {"id": 2336, "nick_name": "群群壁纸"},
        "label_list": [{"id": 834, "name": "大自然"}, {"id": 8, "name": "护眼"}],
    }
    item.update(overrides)
    return item


class HuabaoServiceTests(unittest.TestCase):
    def test_parse_results_maps_static_wallpaper_and_thumbnail(self) -> None:
        result = HuabaoService._parse_results([_item()])

        self.assertEqual(len(result), 1)
        item = result[0]
        self.assertEqual(item["id"], "huabao:281457")
        self.assertEqual(item["url"], "https://browser6.qhimg.com/t0165e949fb5216889d.jpg")
        self.assertEqual(
            item["preview_url"],
            "https://browser6.qhimg.com/dm/600_400_/t0165e949fb5216889d.jpg",
        )
        self.assertEqual(item["title"], "清新自然护眼系列04")
        self.assertEqual(item["author"], "群群壁纸")
        self.assertEqual(item["tags"], ["大自然", "护眼"])
        self.assertEqual(item["filename"], "huabao-281457.jpg")

    def test_parse_results_filters_live_wallpapers_and_invalid_images(self) -> None:
        items = [
            _item(id=1, kind=2),
            _item(id=2, dyna_kind=1),
            _item(id=3, img="javascript:alert(1)"),
            _item(id=4, img="https://example.com/wallpaper.png"),
            _item(id=4, img="https://example.com/duplicate.jpg"),
        ]

        result = HuabaoService._parse_results(items)

        self.assertEqual([item["id"] for item in result], ["huabao:4"])
        self.assertEqual(result[0]["content_type"], "image/png")
        self.assertEqual(result[0]["preview_url"], "https://example.com/wallpaper.png")

    def test_thumbnail_rewrite_handles_non_qhimg_hosts_and_existing_prefix(self) -> None:
        self.assertEqual(
            HuabaoService._thumbnail_url("https://example.com/wallpaper/photo.jpg"),
            "https://example.com/wallpaper/photo.jpg",
        )
        self.assertEqual(
            HuabaoService._thumbnail_url("https://browser6.qhimg.com/dm/496_320_/t01abc.jpg"),
            "https://browser6.qhimg.com/dm/600_400_/t01abc.jpg",
        )

    def test_parse_results_respects_result_limit(self) -> None:
        items = [_item(id=index) for index in range(40)]

        result = HuabaoService._parse_results(items, limit=30)

        self.assertEqual(len(result), 30)

    def test_search_requests_static_page_and_maps_response(self) -> None:
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"code": 0, "data": {"list": [_item()]}}
        session = Mock()
        session.get.return_value = response

        result = HuabaoService(session=session).search("风景壁纸")

        self.assertEqual(len(result), 1)
        _, kwargs = session.get.call_args
        self.assertEqual(kwargs["params"]["q"], "风景壁纸")
        self.assertEqual(kwargs["params"]["size"], 50)
        self.assertEqual(kwargs["headers"]["Referer"], "https://bizhi.360.cn/")

    def test_search_raises_on_invalid_payload(self) -> None:
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"code": 400, "msg": "参数错误", "data": {}}
        session = Mock()
        session.get.return_value = response

        with self.assertRaisesRegex(RuntimeError, "无效"):
            HuabaoService(session=session).search("风景壁纸")


if __name__ == "__main__":
    unittest.main()
