from __future__ import annotations

import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from backend.api import BackendAPI
from backend.services.little_tree_ai import (
    LITTLE_TREE_AI_CLIENT_ID,
    LITTLE_TREE_AI_PROVIDER_ID,
    LITTLE_TREE_AI_REDIRECT_URI,
    LittleTreeAIService,
)


class _FakeResponse:
    def __init__(
        self,
        payload: dict | None = None,
        status_code: int = 200,
        headers: dict[str, str] | None = None,
        content: bytes = b"",
    ) -> None:
        self._payload = payload or {}
        self.status_code = status_code
        self.headers = headers or {}
        self.content = content

    def json(self) -> dict:
        return self._payload

    def iter_content(self, chunk_size: int = 1024):  # pragma: no cover - compatibility
        yield b""

    def close(self) -> None:
        return None

class _FakeStore:
    def __init__(self, data: dict | None = None) -> None:
        self.data = data or {}

    def get(self, key: str, default: object = None) -> object:
        current: object = self.data
        for part in key.split("."):
            if not isinstance(current, dict) or part not in current:
                return default
            current = current[part]
        return current

    def set(self, key: str, value: object) -> None:
        parts = key.split(".")
        current = self.data
        for part in parts[:-1]:
            child = current.get(part)
            if not isinstance(child, dict):
                child = {}
                current[part] = child
            current = child
        current[parts[-1]] = value


class LittleTreeAIProviderSyncTests(unittest.TestCase):
    def test_sync_adds_provider_and_preserves_selected_model(self) -> None:
        api = BackendAPI.__new__(BackendAPI)
        api.store = _FakeStore({
            "generate.providers": [],
            "generate.active_provider_id": "pollinations",
        })
        provider = BackendAPI._sync_little_tree_ai_provider(
            api,
            [
                {"id": "gpt-image-2.6-flare", "name": "GPT Image 2.6 Flare", "image": True},
                {"id": "flux", "name": "Flux", "image": True},
                {"id": "gpt-4o", "name": "GPT-4o", "image": False},
            ],
        )

        self.assertEqual(provider["id"], LITTLE_TREE_AI_PROVIDER_ID)
        self.assertEqual(provider["format"], "little-tree-ai")
        self.assertEqual(provider["model"], "flux")
        self.assertEqual(
            provider["models"],
            [{"id": "flux", "name": "Flux"}, {"id": "gpt-image-2.6-flare", "name": "GPT Image 2.6 Flare"}],
        )

        api.store.set("generate.providers", [
            {"id": "pollinations", "format": "pollinations"},
            {**provider, "model": "gpt-image-2.6-flare", "modelName": "GPT Image 2.6 Flare"},
        ])
        api.store.set("generate.active_provider_id", LITTLE_TREE_AI_PROVIDER_ID)
        refreshed = BackendAPI._sync_little_tree_ai_provider(
            api,
            [
                {"id": "flux", "name": "Flux", "image": True},
                {"id": "gpt-image-2.6-flare", "name": "GPT Image 2.6 Flare", "image": True},
            ],
        )
        self.assertEqual(refreshed["model"], "gpt-image-2.6-flare")

        BackendAPI._remove_little_tree_ai_provider(api)
        providers = api.store.get("generate.providers")
        self.assertEqual(len(providers), 1)  # type: ignore[arg-type]
        self.assertEqual(api.store.get("generate.active_provider_id"), "pollinations")


class _FakeServer:
    def __init__(self, address: tuple[str, int], handler: object) -> None:
        self.address = address
        self.handler = handler
        self.daemon_threads = False

    def serve_forever(self) -> None:
        return None

    def shutdown(self) -> None:
        return None

    def server_close(self) -> None:
        return None


class LittleTreeAIServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temp = tempfile.TemporaryDirectory()
        self.service = LittleTreeAIService(Path(self._temp.name) / "little_tree_ai.json")

    def tearDown(self) -> None:
        self.service._stop_callback_server(wait=True)
        self._temp.cleanup()

    def test_login_builds_pkce_authorization_url(self) -> None:
        with (
            patch("backend.services.little_tree_ai.ThreadingHTTPServer", _FakeServer),
            patch("backend.services.little_tree_ai.webbrowser.open", return_value=True),
        ):
            started = self.service.start_login()

        parsed = urlparse(started["authorization_url"])
        params = parse_qs(parsed.query)
        self.assertEqual(parsed.path, "/oauth/authorize")
        self.assertEqual(params["client_id"], [LITTLE_TREE_AI_CLIENT_ID])
        self.assertEqual(params["redirect_uri"], [LITTLE_TREE_AI_REDIRECT_URI])
        self.assertEqual(params["code_challenge_method"], ["S256"])
        self.assertEqual(len(params["state"][0]), 43)
        self.assertEqual(len(params["code_challenge"][0]), 43)
        self.assertIn("checkin:write", params["scope"][0])
        self.assertEqual(self.service.login_state()["status"], "pending")

    def test_callback_validates_state_and_stores_tokens(self) -> None:
        self.service._login_status = "pending"
        self.service._pending_state = "expected-state"
        self.service._pending_verifier = "verifier"
        with patch.object(
            self.service,
            "_exchange_code",
            return_value={
                "access_token": "oa_access",
                "refresh_token": "or_refresh",
                "expires_in": 3600,
            },
        ):
            ok, _ = self.service.handle_callback({
                "state": ["expected-state"],
                "code": ["authorization-code"],
            })

        self.assertTrue(ok)
        self.assertTrue(self.service.is_authenticated())
        self.assertEqual(self.service._access_token(), "oa_access")
        self.assertEqual(self.service.login_state()["status"], "authorized")

    def test_callback_rejects_wrong_state(self) -> None:
        self.service._login_status = "pending"
        self.service._pending_state = "expected-state"
        self.service._pending_verifier = "verifier"

        ok, message = self.service.handle_callback({
            "state": ["other-state"],
            "code": ["authorization-code"],
        })

        self.assertFalse(ok)
        self.assertIn("校验失败", message)
        self.assertEqual(self.service.login_state()["status"], "error")

    def test_expired_access_token_is_refreshed_and_rotated(self) -> None:
        self.service._save_tokens({
            "access_token": "old-access",
            "refresh_token": "old-refresh",
            "expires_in": 3600,
        })
        self.service._tokens["expires_at"] = time.time() - 1  # type: ignore[index]
        with patch(
            "backend.services.little_tree_ai.requests.post",
            return_value=_FakeResponse({
                "access_token": "new-access",
                "refresh_token": "new-refresh",
                "expires_in": 3600,
            }),
        ) as post:
            token = self.service._access_token()

        self.assertEqual(token, "new-access")
        post.assert_called_once()
        self.assertEqual(post.call_args.kwargs["data"]["grant_type"], "refresh_token")
        self.assertEqual(self.service._load_tokens()["refresh_token"], "new-refresh")  # type: ignore[index]

    def test_request_refreshes_once_after_401(self) -> None:
        self.service._save_tokens({
            "access_token": "expired-access",
            "refresh_token": "refresh-token",
            "expires_in": 3600,
        })
        responses = [
            _FakeResponse({"error": "invalid_token"}, status_code=401),
            _FakeResponse({"success": True}, status_code=200),
        ]
        with (
            patch("backend.services.little_tree_ai.requests.request", side_effect=responses) as request,
            patch("backend.services.little_tree_ai.requests.post", return_value=_FakeResponse({
                "access_token": "fresh-access",
                "refresh_token": "refresh-token",
                "expires_in": 3600,
            })),
        ):
            payload = self.service._request("GET", "https://example.invalid/api")

        self.assertEqual(payload, {"success": True})
        self.assertEqual(request.call_count, 2)
        self.assertEqual(
            request.call_args_list[1].kwargs["headers"]["Authorization"],
            "Bearer fresh-access",
        )

    def test_models_are_normalized_with_image_capability(self) -> None:
        with patch.object(self.service, "_request", return_value={
            "data": [
                {"id": "gpt-image-2.6-flare", "name": "GPT Image 2.6 Flare", "supported_endpoint_types": ["image-generation"]},
                {"id": "gpt-4o", "name": "GPT-4o", "supported_endpoint_types": ["openai"]},
                {"id": "flux", "name": "Flux"},
            ],
        }):
            models = self.service.get_models()

        self.assertEqual([model["id"] for model in models], ["gpt-image-2.6-flare", "gpt-4o", "flux"])
        self.assertTrue(models[0]["image"])
        self.assertFalse(models[1]["image"])
        self.assertTrue(models[2]["image"])

    def test_grouped_model_response_is_flattened(self) -> None:
        with patch.object(self.service, "_request", return_value={
            "success": True,
            "data": [
                {"name": "default", "models": [{"id": "flux", "name": "Flux"}]},
                {"name": "vip", "models": [{"id": "gpt-image-2", "name": "GPT Image 2"}]},
            ],
        }):
            models = self.service.get_models()

        self.assertEqual([model["id"] for model in models], ["flux", "gpt-image-2"])

    def test_generate_image_forwards_openai_body(self) -> None:
        with patch.object(
            self.service,
            "_request",
            return_value={"data": [{"url": "https://example.com/image.png"}]},
        ) as request:
            result = self.service.generate_image({
                "model": "gpt-image-2.6-flare",
                "prompt": "a tree",
                "n": 99,
                "size": "1024x1024",
                "quality": "high",
                "response_format": "url",
            })

        self.assertEqual(result["data"][0]["url"], "https://example.com/image.png")
        body = request.call_args.kwargs["json_body"]
        self.assertEqual(body["model"], "gpt-image-2.6-flare")
        self.assertEqual(body["prompt"], "a tree")
        self.assertEqual(body["n"], 8)
        self.assertEqual(body["response_format"], "url")

    def test_avatar_is_returned_as_data_url(self) -> None:
        with (
            patch.object(self.service, "_access_token", return_value="token"),
            patch(
                "backend.services.little_tree_ai.requests.get",
                return_value=_FakeResponse(
                    headers={"Content-Type": "image/png"},
                    content=b"avatar-bytes",
                ),
            ),
        ):
            avatar = self.service.get_avatar()

        self.assertIsNotNone(avatar)
        self.assertTrue(avatar["data_url"].startswith("data:image/png;base64,"))  # type: ignore[index]

    def test_status_cache_avoids_repeated_upstream_calls(self) -> None:
        self.service._save_tokens({
            "access_token": "access",
            "refresh_token": "refresh",
            "expires_in": 3600,
        })
        with (
            patch.object(self.service, "get_userinfo", return_value={"name": "Tree"}) as userinfo,
            patch.object(self.service, "get_quota", return_value={"quota": 100}) as quota,
            patch.object(self.service, "get_checkin", return_value={"stats": {}}) as checkin,
        ):
            first = self.service.get_status()
            second = self.service.get_status()
            forced = self.service.get_status(force=True)

        self.assertEqual(first["user"], {"name": "Tree"})
        self.assertEqual(second["quota"], {"quota": 100})
        self.assertEqual(forced["user"], {"name": "Tree"})
        self.assertEqual(userinfo.call_count, 2)
        self.assertEqual(quota.call_count, 2)
        self.assertEqual(checkin.call_count, 2)

    def test_status_is_disconnected_without_tokens(self) -> None:
        status = self.service.get_status()
        self.assertFalse(status["connected"])
        self.assertEqual(status["error"], "")
        self.assertEqual(status["redirect_uri"], LITTLE_TREE_AI_REDIRECT_URI)


if __name__ == "__main__":
    unittest.main()
