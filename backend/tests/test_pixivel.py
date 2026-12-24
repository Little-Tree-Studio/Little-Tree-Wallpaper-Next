from __future__ import annotations

from unittest.mock import MagicMock
from urllib.parse import parse_qs, urlparse

import pytest

from backend.api import BackendAPI
from backend.services.pixivel import PixivelService


def _api_with_source(source_id: str) -> BackendAPI:
    api = object.__new__(BackendAPI)
    api.store = MagicMock()
    api.store.get.return_value = source_id
    api._api_token = "test-token"
    return api


def test_pixiv_image_urls_use_selected_proxy() -> None:
    image = "https://i.pximg.net/img-master/img/2024/01/01/00/00/00/123_p0_master1200.jpg"

    for proxy_id, expected_host in (
        ("yuki", "i.yuki.sh"),
        ("azuremio", "pixiv.azuremio.top"),
        ("qiusyan", "pximg.0080417.xyz"),
        ("official", "i.pximg.net"),
    ):
        service = PixivelService(image_proxy=proxy_id)
        rewritten = service._rewrite_image_url(image)

        assert rewritten == image.replace("i.pximg.net", expected_host)


def test_pixiv_image_urls_can_switch_between_known_proxy_hosts() -> None:
    image = "https://pixiv.azuremio.top/img-master/img/example.jpg"
    service = PixivelService(image_proxy="qiusyan")

    assert service._rewrite_image_url(image) == image.replace("pixiv.azuremio.top", "pximg.0080417.xyz")


def test_official_source_wraps_cdn_urls_with_the_local_proxy() -> None:
    image = "https://i.pximg.net/c/540x540_70/img-master/img/example.jpg"
    api = _api_with_source("official")

    wrapped = api._build_pixivel_proxy_url(image)

    parsed = urlparse(wrapped)
    assert parsed.path == "/api/pixiv-image"
    assert parse_qs(parsed.query) == {"url": [image], "token": ["test-token"]}


def test_public_mirror_urls_are_loaded_directly() -> None:
    image = "https://i.pximg.net/c/540x540_70/img-master/img/example.jpg"
    api = _api_with_source("yuki")

    assert api._build_pixivel_proxy_url(image) == image.replace("i.pximg.net", "i.yuki.sh")


def test_official_source_wraps_ranking_thumbnails() -> None:
    api = _api_with_source("official")
    api.pixivel_service = MagicMock()
    api.pixivel_service.query_ranking.return_value = [
        {"preview_url": "https://i.pximg.net/c/540x540_70/img-master/img/example.jpg"},
    ]

    works = api.query_pixivel_ranking()

    parsed = urlparse(works[0]["preview_url"])
    assert parsed.path == "/api/pixiv-image"
    assert parse_qs(parsed.query)["url"] == ["https://i.pximg.net/c/540x540_70/img-master/img/example.jpg"]
    assert works[0]["metadata"]["original_preview_url"] == (
        "https://i.pximg.net/c/540x540_70/img-master/img/example.jpg"
    )


def test_r18_ranking_requires_nsfw_setting() -> None:
    api = _api_with_source("yuki")
    api.store.get.side_effect = lambda key, default=None: False if key == "wallpaper.allow_NSFW" else "yuki"
    api.pixivel_service = MagicMock()

    with pytest.raises(ValueError, match="NSFW"):
        api.query_pixivel_ranking(mode="day_r18")

    api.pixivel_service.query_ranking.assert_not_called()
