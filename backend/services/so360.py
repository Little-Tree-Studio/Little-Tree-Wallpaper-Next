from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse, urlunparse

import requests

_DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


class So360ImageService:
    """Read 360 image search's public JSON endpoint and normalize results."""

    _SEARCH_URL = "https://image.so.com/j"
    _REFERER = "https://image.so.com/"
    _MAX_PAGE_SIZE = 30
    _EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"})

    def __init__(self, session: requests.Session | None = None) -> None:
        self._session = session or requests.Session()

    def search(
        self,
        query: str,
        page: int = 1,
        per_page: int = 30,
        user_agent: str = _DEFAULT_USER_AGENT,
    ) -> list[dict[str, Any]]:
        term = str(query or "").strip()
        if not term:
            return []
        page_number = max(1, int(page))
        page_size = max(1, min(int(per_page), self._MAX_PAGE_SIZE))
        response = self._session.get(
            self._SEARCH_URL,
            params={"q": term, "sn": (page_number - 1) * page_size, "pn": page_size},
            headers={
                "User-Agent": user_agent,
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-CN,zh;q=0.9",
                "Referer": self._REFERER,
            },
            timeout=20,
        )
        if response.status_code == 429:
            raise RuntimeError("360 图片请求过于频繁，请稍后重试")
        response.raise_for_status()
        payload = response.json()
        items = payload.get("list") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise RuntimeError("360 图片返回了无效的搜索数据")
        return self._parse_results(items, page_size)

    @classmethod
    def _parse_results(cls, items: list[Any], limit: int) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for raw in items:
            if not isinstance(raw, dict):
                continue
            original_url = cls._validated_url(raw.get("img") or raw.get("link") or "")
            if not original_url:
                continue
            key = str(raw.get("id") or raw.get("md5") or raw.get("key") or "").strip()
            if not key:
                key = hashlib.md5(original_url.encode("utf-8")).hexdigest()[:16]
            if key in seen:
                continue
            seen.add(key)
            preview_url = cls._normalized_preview_url(
                raw.get("_thumb") or raw.get("thumb") or raw.get("thumb_bak") or ""
            )
            title = str(raw.get("title") or raw.get("litetitle") or f"360 图片 {key}").strip()
            extension = cls._extension(original_url)
            results.append(
                {
                    "id": f"so360:{key}",
                    "url": original_url,
                    "preview_url": preview_url or original_url,
                    "source_url": original_url,
                    "referer": cls._REFERER,
                    "filename": f"so360-{key}{extension}",
                    "content_type": cls._content_type(extension),
                    "title": title,
                    "tags": [],
                    "width": cls._positive_int(raw.get("width")),
                    "height": cls._positive_int(raw.get("height")),
                }
            )
            if len(results) >= limit:
                break
        return results

    @classmethod
    def _normalized_preview_url(cls, value: Any) -> str:
        url = cls._validated_url(value)
        if not url:
            return ""
        parsed = urlparse(url)
        # The p3-p5 thumbnail shards intermittently fail to load in WebView2;
        # every shard serves the same resized files, so pin to a reliable one.
        if re.fullmatch(r"p\d+\.ssl\.qhimgs1\.com", (parsed.hostname or "").lower()):
            return urlunparse(parsed._replace(netloc="p1.ssl.qhimgs1.com"))
        return url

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
            ".gif": "image/gif",
            ".bmp": "image/bmp",
            ".avif": "image/avif",
        }.get(extension, "image/jpeg")

    @staticmethod
    def _positive_int(value: Any) -> int | None:
        try:
            parsed = int(str(value).strip())
        except (TypeError, ValueError):
            return None
        return parsed if parsed > 0 else None
