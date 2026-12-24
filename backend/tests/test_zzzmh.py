from __future__ import annotations

import unittest
from unittest.mock import Mock

from backend.services.zzzmh import ZzzmhService

PID = "ada26323b713df2d0c0666677ea85891"

CARD_HTML = (
    '<a class="card" href="/wallpaper/ada26323b713df2d0c0666677ea85891" '
    'data-pid="ada26323b713df2d0c0666677ea85891" style="background:#a6d4f2">'
    '<img loading="lazy" decoding="async" '
    'src="https://imageai.zzzmh.cn/wallpaper/desktop/view/small/efe0a570baed39e9b10a287180ba2ab6.webp" '
    'alt="对称构图写实摄影，中部一排连绵岩峰峰顶与山脊覆雪。" width="640" height="400">'
    '<span class="tag">风景</span>'
    '<div class="cap"><span>湖对岸那排覆雪岩峰 整排倒影落进青绿湖里</span>'
    '<div class="ca"><button class="ib" data-fav="ada26323b713df2d0c0666677ea85891" title="喜欢" type="button">'
    '<svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-9.2-9.4"/></svg></button></div></div></a>'
    '<a class="card" href="/wallpaper/ba97d89cb18434b3964d416f95f1d79d" '
    'data-pid="ba97d89cb18434b3964d416f95f1d79d">'
    '<img src="https://imageai.zzzmh.cn/wallpaper/desktop/view/small/d93bf23fe8fd16caf15c1900c64081f6.webp" '
    'alt="清晨写实摄影" width="640" height="400">'
    '<span class="tag">风景</span><div class="cap"><span>结霜草甸上的小木屋</span></div></a>'
)

DETAIL_HTML = (
    f'<div class="dv" data-pid="{PID}" data-prev="prev" data-next="next" '
    'data-title="湖对岸那排覆雪岩峰 整排倒影落进青绿湖里 风景壁纸 4K · 极简壁纸">'
    '<div class="dv-body"><div class="dv-stage">'
    '<div class="frame" style="background-image:url(\'https://imageai.zzzmh.cn/wallpaper/desktop/view/small/efe0a570baed39e9b10a287180ba2ab6.webp\')">'
    '<img src="https://imageai.zzzmh.cn/wallpaper/desktop/view/large/011e9c401de53674f755759ba767f7be.webp" '
    'alt="对称构图写实摄影" width="1920" height="1200" onload="this.classList.add(\'ok\')"></div>'
    '<nav class="dv-path" aria-label="分类">'
    '<a href="/gallery?cat=%e6%91%84%e5%bd%b1">摄影</a><span aria-hidden="true">/</span>'
    '<a href="/gallery?type=%e9%a3%8e%e6%99%af">风景</a></nav>'
    '<h1 class="dv-title">湖对岸那排覆雪岩峰 整排倒影落进青绿湖里</h1>'
    '<div class="mix"><a class="mix-t" href="/gallery?tag=%E9%9B%AA%E5%B1%B1">雪山</a>'
    '<a class="mix-t" href="/gallery?tag=%E5%80%92%E5%BD%B1">倒影</a>'
    '<a class="mix-t" href="/gallery?tag=%E6%B9%96%E6%B3%8A">湖泊</a></div>'
    '</div></div></div>'
)


class ZzzmhServiceTests(unittest.TestCase):
    def test_parse_cards_extracts_card_fields_and_skips_foreign_hosts(self) -> None:
        items = ZzzmhService._parse_cards(CARD_HTML)

        self.assertEqual(len(items), 2)
        first = items[0]
        self.assertEqual(first["id"], f"zzzmh:{PID}")
        self.assertEqual(first["pid"], PID)
        self.assertEqual(
            first["preview_url"],
            "https://imageai.zzzmh.cn/wallpaper/desktop/view/small/efe0a570baed39e9b10a287180ba2ab6.webp",
        )
        self.assertEqual(first["title"], "湖对岸那排覆雪岩峰 整排倒影落进青绿湖里")
        self.assertEqual(first["tags"], ["风景"])
        self.assertEqual(first["source_page_url"], f"https://bz.zzzmh.cn/wallpaper/{PID}")
        self.assertEqual(first["width"], 640)
        self.assertEqual(first["height"], 400)
        self.assertEqual(items[1]["pid"], "ba97d89cb18434b3964d416f95f1d79d")

    def test_parse_detail_extracts_large_url_title_category_and_tags(self) -> None:
        detail = ZzzmhService._parse_detail(DETAIL_HTML, PID)

        self.assertEqual(
            detail["url"],
            "https://imageai.zzzmh.cn/wallpaper/desktop/view/large/011e9c401de53674f755759ba767f7be.webp",
        )
        self.assertEqual(detail["preview_url"], detail["url"])
        self.assertEqual(detail["title"], "湖对岸那排覆雪岩峰 整排倒影落进青绿湖里")
        self.assertEqual(detail["category"], "摄影 / 风景")
        self.assertEqual(detail["tags"], ["雪山", "倒影", "湖泊"])
        self.assertEqual(detail["width"], 1920)
        self.assertEqual(detail["height"], 1200)
        self.assertEqual(detail["filename"], f"zzzmh-{PID}.webp")

    def test_parse_detail_raises_when_original_image_is_missing(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "原图"):
            ZzzmhService._parse_detail('<div class="dv" data-pid="x"></div>', "x")

    def test_query_search_uses_search_params_and_reports_more(self) -> None:
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"cards": CARD_HTML, "total": "1858", "next": 24}
        session = Mock()
        session.get.return_value = response

        page = ZzzmhService(session=session).query("风景", offset=0, sort="hot")

        self.assertEqual(len(page["items"]), 2)
        self.assertEqual(page["total"], 1858)
        self.assertEqual(page["next"], 24)
        self.assertTrue(page["has_more"])
        _, kwargs = session.get.call_args
        self.assertEqual(
            kwargs["params"],
            {"offset": 0, "q": "风景", "from": "search", "sort": "hot"},
        )

    def test_query_category_uses_cat_type_and_collection_end(self) -> None:
        response = Mock()
        response.status_code = 200
        response.json.return_value = {"cards": CARD_HTML, "total": 3094, "next": -1}
        session = Mock()
        session.get.return_value = response

        page = ZzzmhService(session=session).query(category="摄影", subcategory="风景", offset=24, sort="new")

        self.assertEqual(page["next"], None)
        self.assertFalse(page["has_more"])
        _, kwargs = session.get.call_args
        self.assertEqual(
            kwargs["params"],
            {"offset": 24, "cat": "摄影", "type": "风景", "sort": "new"},
        )

    def test_query_validates_category_and_sort(self) -> None:
        service = ZzzmhService(session=Mock())

        with self.assertRaisesRegex(ValueError, "分类"):
            service.query(category="不存在")
        with self.assertRaisesRegex(ValueError, "子分类"):
            service.query(category="摄影", subcategory="华丽")
        with self.assertRaisesRegex(ValueError, "排序"):
            service.query(sort="unknown")

    def test_get_detail_rejects_invalid_pid_and_caches_result(self) -> None:
        response = Mock()
        response.status_code = 200
        response.text = DETAIL_HTML
        session = Mock()
        session.get.return_value = response
        service = ZzzmhService(session=session)

        with self.assertRaisesRegex(ValueError, "编号"):
            service.get_detail("../../etc/passwd")

        first = service.get_detail(PID)
        second = service.get_detail(PID)

        self.assertEqual(first["url"], second["url"])
        self.assertEqual(session.get.call_count, 1)
        self.assertNotIn("token", first)


if __name__ == "__main__":
    unittest.main()
