from __future__ import annotations

import json
import unittest
from unittest.mock import patch

from backend.api import (
    _fetch_generate_models,
    _generate_models_url,
    _normalize_generate_models,
)


class _FakeResponse:
    def __init__(self, body: bytes, status_code: int = 200) -> None:
        self._body = body
        self.status_code = status_code
        self.headers = {"Content-Length": str(len(body))}
        self.closed = False

    def iter_content(self, chunk_size: int = 1024):
        for offset in range(0, len(self._body), chunk_size):
            yield self._body[offset : offset + chunk_size]

    def close(self) -> None:
        self.closed = True


class GenerateModelsUrlTests(unittest.TestCase):
    def test_adds_models_path_to_api_root(self) -> None:
        self.assertEqual(
            _generate_models_url({"endpoint": "https://api.example.com/v1/"}),
            "https://api.example.com/v1/models",
        )

    def test_keeps_explicit_models_url(self) -> None:
        self.assertEqual(
            _generate_models_url({"endpoint": "https://api.example.com/v1/models"}),
            "https://api.example.com/v1/models",
        )

    def test_strips_generation_paths(self) -> None:
        self.assertEqual(
            _generate_models_url({"endpoint": "https://image.pollinations.ai/prompt"}),
            "https://image.pollinations.ai/models",
        )
        self.assertEqual(
            _generate_models_url({"endpoint": "https://api.example.com/v1/images/generations"}),
            "https://api.example.com/v1/models",
        )

    def test_rejects_invalid_endpoints(self) -> None:
        for endpoint in ("", "file:///tmp/models", "https:///models", "not a url"):
            with self.subTest(endpoint=endpoint), self.assertRaises(ValueError):
                _generate_models_url({"endpoint": endpoint})


class GenerateModelsNormalizationTests(unittest.TestCase):
    def test_normalizes_openai_data_shape_and_deduplicates(self) -> None:
        models = _normalize_generate_models({
            "data": [
                {"id": "z-model", "name": "Z Model"},
                {"id": "a-model", "display_name": "A Model"},
                {"id": "a-model", "name": "Duplicate"},
                {"name": "missing id"},
            ]
        })

        self.assertEqual(
            models,
            [{"id": "a-model", "name": "A Model"}, {"id": "z-model", "name": "Z Model"}],
        )

    def test_normalizes_bare_model_lists(self) -> None:
        self.assertEqual(
            _normalize_generate_models(["flux", "sana"]),
            [{"id": "flux", "name": "flux"}, {"id": "sana", "name": "sana"}],
        )

    def test_ignores_unknown_shapes(self) -> None:
        self.assertEqual(_normalize_generate_models({"foo": []}), [])
        self.assertEqual(_normalize_generate_models(None), [])


class GenerateModelsFetchTests(unittest.TestCase):
    def test_fetches_models_with_bearer_token(self) -> None:
        response = _FakeResponse(json.dumps({"data": [{"id": "gpt-image-1", "name": "GPT Image 1"}]}).encode())
        with patch("requests.get", return_value=response) as get:
            models = _fetch_generate_models({
                "endpoint": "https://api.example.com/v1",
                "apiKey": "secret",
            })

        self.assertEqual(models, [{"id": "gpt-image-1", "name": "GPT Image 1"}])
        get.assert_called_once()
        args, kwargs = get.call_args
        self.assertEqual(args[0], "https://api.example.com/v1/models")
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer secret")
        self.assertTrue(response.closed)

    def test_surfaces_upstream_status_and_closes_response(self) -> None:
        response = _FakeResponse(b'{"error": "invalid key"}', status_code=401)
        with (
            patch("requests.get", return_value=response),
            self.assertRaisesRegex(ValueError, "HTTP 401"),
        ):
            _fetch_generate_models({"endpoint": "https://api.example.com/v1", "apiKey": "bad"})

        self.assertTrue(response.closed)


if __name__ == "__main__":
    unittest.main()
