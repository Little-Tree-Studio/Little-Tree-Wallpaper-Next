from __future__ import annotations

import hashlib
import html
import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests

_DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


class BingImageService:
    """Parse Bing image search's async HTML result cards."""

    _SEARCH_URL = "https://cn.bing.com/images/async"
    _REFERER = "https://cn.bing.com/images/search"
    _RESULT_LINK = re.compile(r'<a\b[^>]*\bclass="[^"]*\biusc\b[^"]*"[^>]*>', re.IGNORECASE)
    _RESULT_DATA = re.compile(r'\bm="([^"]*)"', re.IGNORECASE)
    _MAX_PAGE_SIZE = 35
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
            params={
                "q": term,
                "first": (page_number - 1) * page_size,
                "count": page_size,
                "mmasync": "1",
            },
            headers={
                "User-Agent": user_agent,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
                "Referer": self._REFERER,
            },
            timeout=20,
        )
        if response.status_code == 429:
            raise RuntimeError("必应图片请求过于频繁，请稍后重试")
        response.raise_for_status()
        return self._parse_results(response.text, page_size)

    @classmethod
    def _parse_results(cls, page_html: str, limit: int) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for tag in cls._RESULT_LINK.findall(page_html):
            match = cls._RESULT_DATA.search(tag)
            if not match:
                continue
            try:
                data = json.loads(html.unescape(match.group(1)))
            except json.JSONDecodeError:
                continue
            if not isinstance(data, dict):
                continue
            original_url = cls._validated_url(data.get("murl"))
            if not original_url:
                continue
            key = str(data.get("md5") or "").strip()
            if not key:
                key = hashlib.md5(original_url.encode("utf-8")).hexdigest()[:16]
            if key in seen:
                continue
            seen.add(key)
            preview_url = cls._validated_url(data.get("turl"))
            title = html.unescape(str(data.get("t") or data.get("desc") or f"必应图片 {key}")).strip()
            page_url = cls._validated_url(data.get("purl"))
            extension = cls._extension(original_url)
            item: dict[str, Any] = {
                "id": f"bingimg:{key}",
                "url": original_url,
                "preview_url": preview_url or original_url,
                "source_url": original_url,
                "referer": "https://cn.bing.com/",
                "filename": f"bing-{key}{extension}",
                "content_type": cls._content_type(extension),
                "title": title,
                "tags": [],
            }
            if page_url:
                item["source_page_url"] = page_url
            results.append(item)
            if len(results) >= limit:
                break
        return results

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
