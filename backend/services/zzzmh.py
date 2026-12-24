from __future__ import annotations

import html
import threading
from collections import OrderedDict
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urlparse

import requests

_DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

_VOID_TAGS = frozenset(
    {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
)


def _positive_int(value: Any) -> int | None:
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


class _CardsParser(HTMLParser):
    """Extract wallpaper cards from the HTML fragment returned by /api/cards."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.raw_cards: list[dict[str, Any]] = []
        self._card: dict[str, Any] | None = None
        self._depth = 0
        self._in_tag_label = False
        self._tag_parts: list[str] = []
        self._cap_depth = 0
        self._capturing_title = False
        self._title_parts: list[str] = []
        self._title_done = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {key: value or "" for key, value in attrs}
        classes = set(values.get("class", "").split())
        if self._card is None:
            if tag == "a" and "card" in classes:
                self._card = {
                    "href": values.get("href", "").strip(),
                    "pid": values.get("data-pid", "").strip(),
                    "tag": "",
                    "title": "",
                    "preview_url": "",
                    "alt": "",
                    "width": values.get("width", ""),
                    "height": values.get("height", ""),
                }
                self._depth = 1
            return
        if tag not in _VOID_TAGS:
            self._depth += 1
        if tag == "img" and not self._card["preview_url"]:
            self._card["preview_url"] = values.get("src", "").strip()
            self._card["alt"] = values.get("alt", "").strip()
            self._card["width"] = values.get("width", "")
            self._card["height"] = values.get("height", "")
        elif tag == "span" and "tag" in classes and not self._card["tag"]:
            self._in_tag_label = True
            self._tag_parts = []
        elif tag == "div" and "cap" in classes:
            self._cap_depth = self._depth
        elif (
            tag == "span"
            and self._cap_depth
            and self._depth == self._cap_depth + 1
            and not self._title_done
        ):
            self._capturing_title = True
            self._title_parts = []
            self._title_done = True

    def handle_data(self, data: str) -> None:
        if self._in_tag_label:
            self._tag_parts.append(data)
        if self._capturing_title:
            self._title_parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if self._card is None:
            return
        if tag == "span" and self._in_tag_label:
            self._card["tag"] = "".join(self._tag_parts).strip()
            self._in_tag_label = False
        if tag == "span" and self._capturing_title:
            self._card["title"] = "".join(self._title_parts).strip()
            self._capturing_title = False
        if tag == "a" and self._depth == 1:
            self.raw_cards.append(self._card)
            self._card = None
            self._depth = 0
            self._cap_depth = 0
            self._title_done = False
            return
        if tag not in _VOID_TAGS:
            self._depth = max(1, self._depth - 1)
            if self._cap_depth and self._depth < self._cap_depth:
                self._cap_depth = 0


class _DetailParser(HTMLParser):
    """Extract the standard-resolution image, title, path and tags from a detail fragment."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.pid = ""
        self.title = ""
        self.large_url = ""
        self.width = ""
        self.height = ""
        self.category_parts: list[str] = []
        self.tags: list[str] = []
        self._in_path = False
        self._in_path_link = False
        self._path_parts: list[str] = []
        self._in_title = False
        self._title_parts: list[str] = []
        self._in_tag = False
        self._tag_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = {key: value or "" for key, value in attrs}
        classes = set(values.get("class", "").split())
        if tag == "div" and "dv" in classes:
            self.pid = values.get("data-pid", "").strip()
        elif tag == "nav" and "dv-path" in classes:
            self._in_path = True
        elif tag == "a" and self._in_path:
            self._in_path_link = True
            self._path_parts = []
        elif tag == "a" and "mix-t" in classes:
            self._in_tag = True
            self._tag_parts = []
        elif tag == "h1" and "dv-title" in classes:
            self._in_title = True
            self._title_parts = []
        elif tag == "img" and not self.large_url:
            src = values.get("src", "").strip()
            if "/large/" in src:
                self.large_url = src
                self.width = values.get("width", "")
                self.height = values.get("height", "")

    def handle_data(self, data: str) -> None:
        if self._in_path_link:
            self._path_parts.append(data)
        if self._in_title:
            self._title_parts.append(data)
        if self._in_tag:
            self._tag_parts.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._in_path_link:
            text = "".join(self._path_parts).strip()
            if text:
                self.category_parts.append(text)
            self._in_path_link = False
        elif tag == "a" and self._in_tag:
            text = "".join(self._tag_parts).strip()
            if text and text not in self.tags:
                self.tags.append(text)
            self._in_tag = False
        elif tag == "nav" and self._in_path:
            self._in_path = False
        elif tag == "h1" and self._in_title:
            self.title = "".join(self._title_parts).strip()
            self._in_title = False


class ZzzmhService:
    """Browse, search and resolve wallpapers from 极简壁纸 (bz.zzzmh.cn)."""

    _BASE_URL = "https://bz.zzzmh.cn"
    _CARDS_URL = f"{_BASE_URL}/api/cards"
    _DETAIL_URL = f"{_BASE_URL}/api/wallpaper/{{pid}}"
    _REFERER = f"{_BASE_URL}/gallery"
    PAGE_SIZE = 24
    SORTS = ("rec", "top", "hot", "new")
    CATEGORIES: dict[str, tuple[str, ...]] = {
        "摄影": ("人物", "风景", "动物", "食物"),
        "二次元": ("华丽", "厚涂", "浓彩", "水彩", "质感"),
    }
    _DETAIL_CACHE_LIMIT = 128

    def __init__(self, session: requests.Session | None = None) -> None:
        self._session = session or requests.Session()
        self._detail_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._cache_lock = threading.Lock()

    def query(
        self,
        query: str = "",
        category: str = "",
        subcategory: str = "",
        offset: int = 0,
        sort: str = "rec",
        user_agent: str = _DEFAULT_USER_AGENT,
    ) -> dict[str, Any]:
        term = str(query or "").strip()
        cat = str(category or "").strip()
        sub = str(subcategory or "").strip()
        if cat and cat not in self.CATEGORIES:
            raise ValueError("未知的极简壁纸分类")
        if sub:
            if not cat:
                cat = next((name for name, values in self.CATEGORIES.items() if sub in values), "")
            if not cat or sub not in self.CATEGORIES[cat]:
                raise ValueError("未知的极简壁纸子分类")
        sort_value = str(sort or "rec").strip()
        if sort_value not in self.SORTS:
            raise ValueError("未知的极简壁纸排序方式")
        position = max(0, int(offset))
        params: dict[str, Any] = {"offset": position}
        if term:
            params["q"] = term
            params["from"] = "search"
        else:
            if cat:
                params["cat"] = cat
            if sub:
                params["type"] = sub
        if sort_value != "rec":
            params["sort"] = sort_value

        response = self._session.get(
            self._CARDS_URL,
            params=params,
            headers={
                "User-Agent": user_agent,
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-CN,zh;q=0.9",
                "Referer": self._REFERER,
            },
            timeout=20,
        )
        if response.status_code == 429:
            raise RuntimeError("极简壁纸请求过于频繁，请稍后重试")
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise RuntimeError("极简壁纸返回了无效的列表数据")
        items = self._parse_cards(str(payload.get("cards") or ""))
        total = _positive_int(payload.get("total")) or 0
        next_offset = _positive_int(payload.get("next"))
        has_more = bool(items) and next_offset is not None and next_offset > position
        return {
            "items": items,
            "total": total,
            "next": next_offset if has_more else None,
            "has_more": has_more,
        }

    def get_detail(self, pid: str, user_agent: str = _DEFAULT_USER_AGENT) -> dict[str, Any]:
        identifier = str(pid or "").strip().lower()
        if not identifier or len(identifier) > 64 or any(ch not in "0123456789abcdef" for ch in identifier):
            raise ValueError("无效的极简壁纸编号")
        with self._cache_lock:
            cached = self._detail_cache.get(identifier)
            if cached is not None:
                self._detail_cache.move_to_end(identifier)
                return dict(cached)

        response = self._session.get(
            self._DETAIL_URL.format(pid=identifier),
            headers={
                "User-Agent": user_agent,
                "Accept": "text/html, application/xhtml+xml, */*",
                "Accept-Language": "zh-CN,zh;q=0.9",
                "Referer": self._REFERER,
            },
            timeout=30,
        )
        if response.status_code == 404:
            raise RuntimeError("极简壁纸不存在或已下架")
        if response.status_code == 429:
            raise RuntimeError("极简壁纸请求过于频繁，请稍后重试")
        response.raise_for_status()
        detail = self._parse_detail(response.text, identifier)
        with self._cache_lock:
            self._detail_cache[identifier] = detail
            while len(self._detail_cache) > self._DETAIL_CACHE_LIMIT:
                self._detail_cache.popitem(last=False)
        return dict(detail)

    @classmethod
    def _parse_cards(cls, cards_html: str) -> list[dict[str, Any]]:
        parser = _CardsParser()
        parser.feed(cards_html)
        parser.close()
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for raw in parser.raw_cards:
            pid = str(raw.get("pid") or "").strip()
            href = str(raw.get("href") or "").strip()
            if not pid and href.startswith("/wallpaper/"):
                pid = href.rsplit("/", 1)[-1].strip()
            preview_url = cls._validated_image_url(raw.get("preview_url"))
            if not pid or not preview_url or pid in seen:
                continue
            seen.add(pid)
            title = html.unescape(str(raw.get("title") or "").strip())
            alt = html.unescape(str(raw.get("alt") or "").strip())
            if not title:
                title = alt[:60] or f"极简壁纸 {pid[:8]}"
            tag = html.unescape(str(raw.get("tag") or "").strip())
            source_page_url = f"{cls._BASE_URL}/wallpaper/{pid}"
            items.append(
                {
                    "id": f"zzzmh:{pid}",
                    "pid": pid,
                    "url": preview_url,
                    "preview_url": preview_url,
                    "source_url": preview_url,
                    "source_page_url": source_page_url,
                    "referer": f"{cls._BASE_URL}/",
                    "filename": f"zzzmh-{pid}.webp",
                    "content_type": "image/webp",
                    "title": title,
                    "author": "极简壁纸",
                    "tags": [tag] if tag else [],
                    "width": _positive_int(raw.get("width")),
                    "height": _positive_int(raw.get("height")),
                }
            )
        return items

    @classmethod
    def _parse_detail(cls, detail_html: str, pid: str) -> dict[str, Any]:
        parser = _DetailParser()
        parser.feed(detail_html)
        parser.close()
        large_url = cls._validated_image_url(parser.large_url)
        if not large_url:
            raise RuntimeError("极简壁纸详情页未找到原图地址")
        resolved_pid = parser.pid or pid
        title = html.unescape(parser.title or "").strip() or f"极简壁纸 {resolved_pid[:8]}"
        return {
            "id": f"zzzmh:{resolved_pid}",
            "pid": resolved_pid,
            "url": large_url,
            "preview_url": large_url,
            "source_url": large_url,
            "source_page_url": f"{cls._BASE_URL}/wallpaper/{resolved_pid}",
            "referer": f"{cls._BASE_URL}/",
            "filename": f"zzzmh-{resolved_pid}.webp",
            "content_type": "image/webp",
            "title": title,
            "author": "极简壁纸",
            "category": " / ".join(parser.category_parts),
            "tags": parser.tags[:12],
            "width": _positive_int(parser.width),
            "height": _positive_int(parser.height),
        }

    @staticmethod
    def _validated_image_url(value: Any) -> str:
        text = str(value or "").strip()
        parsed = urlparse(text)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != "imageai.zzzmh.cn":
            return ""
        if not parsed.path.startswith("/wallpaper/"):
            return ""
        return parsed.geturl()
