from __future__ import annotations

import html
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urlunparse

import requests

_DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


class HuabaoService:
    """Search 360 Wallpaper (bizhi.360.cn) for static desktop wallpapers."""

    _SEARCH_URL = "https://mg.huabao.360.cn/search/img"
    _REFERER = "https://bizhi.360.cn/"
    _PAGE_SIZE = 50
    _RESULT_LIMIT = 30
    _STATIC_KIND = 1
    _THUMBNAIL_SUFFIX = "dm/600_400_"
    _QHIMG_HOST = re.compile(
        r"^(?:(?:browser\d+|p\d*|hao\d+)\.(?:ssl\.)?(?:img\.)?(?:qhimg(?:s4)?|qhres|qhmsg|360kuai)\.com"
        r"|(?:se|bs)\d+\.(?:360simg|360sres)\.com)$",
        re.IGNORECASE,
    )
    _EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".bmp"})

    def __init__(self, session: requests.Session | None = None) -> None:
        self._session = session or requests.Session()

    def search(self, query: str, user_agent: str = _DEFAULT_USER_AGENT) -> list[dict[str, Any]]:
        term = str(query or "").strip()
        if not term:
            return []
        response = self._session.get(
            self._SEARCH_URL,
            params={"oft": "", "size": self._PAGE_SIZE, "page": 1, "c": 1, "hsid": "", "q": term},
            headers={
                "User-Agent": user_agent,
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-CN,zh;q=0.9",
                "Referer": self._REFERER,
            },
            timeout=20,
        )
        if response.status_code == 429:
            raise RuntimeError("360 壁纸请求过于频繁，请稍后重试")
        response.raise_for_status()
        payload = response.json()
        data = payload.get("data") if isinstance(payload, dict) else None
        items = data.get("list") if isinstance(data, dict) else None
        if not isinstance(items, list):
            raise RuntimeError("360 壁纸返回了无效的搜索数据")
        return self._parse_results(items, self._RESULT_LIMIT)

    @classmethod
    def _parse_results(cls, items: list[Any], limit: int = _RESULT_LIMIT) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            # kind == 2 entries are live/video wallpapers without a static image.
            if int(raw.get("kind") or 0) != cls._STATIC_KIND:
                continue
            if int(raw.get("dyna_kind") or 0) != 0:
                continue
            image_url = cls._validated_url(raw.get("img"))
            if not image_url:
                continue
            item_id = str(raw.get("id") or "").strip()
            if not item_id or item_id in seen:
                continue
            seen.add(item_id)
            author = raw.get("author") if isinstance(raw.get("author"), dict) else {}
            author_name = html.unescape(str(author.get("nick_name") or "").strip())
            labels = raw.get("label_list") if isinstance(raw.get("label_list"), list) else []
            tags = [
                html.unescape(str(label.get("name") or "").strip())
                for label in labels
                if isinstance(label, dict) and label.get("name")
            ][:8]
            title = html.unescape(str(raw.get("img_title") or f"360 壁纸 {item_id}")).strip()
            extension = cls._extension(image_url)
            results.append(
                {
                    "id": f"huabao:{item_id}",
                    "url": image_url,
                    "preview_url": cls._thumbnail_url(image_url),
                    "source_url": image_url,
                    "source_page_url": cls._REFERER,
                    "referer": cls._REFERER,
                    "filename": f"huabao-{item_id}{extension}",
                    "content_type": cls._content_type(extension),
                    "title": title,
                    "author": author_name,
                    "tags": tags,
                }
            )
            if len(results) >= limit:
                break
        return results

    @classmethod
    def _thumbnail_url(cls, url: str) -> str:
        parsed = urlparse(url)
        if not cls._QHIMG_HOST.match((parsed.hostname or "").lower()):
            return url
        path = parsed.path.lstrip("/")
        path = re.sub(r"^dm/[^/]+/", "", path)
        if not path:
            return url
        return urlunparse(parsed._replace(path=f"/{cls._THUMBNAIL_SUFFIX}/{path}"))

    @classmethod
    def _extension(cls, url: str) -> str:
        suffix = Path(urlparse(url).path).suffix.lower()
        if suffix not in cls._EXTENSIONS:
            return ".jpg"
        return ".jpg" if suffix == ".jpeg" else suffix

    @staticmethod
    def _content_type(extension: str) -> str:
        return {
            ".jpg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
            ".bmp": "image/bmp",
        }.get(extension, "image/jpeg")

    @staticmethod
    def _validated_url(value: Any) -> str:
        text = str(value or "").strip()
        if not text:
            return ""
        if text.startswith("//"):
            text = f"https:{text}"
        parsed = urlparse(text)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return ""
        return parsed.geturl()
