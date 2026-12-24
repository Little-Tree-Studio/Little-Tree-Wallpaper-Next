"""Little Tree AI account OAuth client.

Implements the Authorization Code + PKCE flow described in the site's agent
OAuth guide. Tokens are kept on the backend and never exposed to the webview.
The browser callback is received by a short-lived loopback HTTP server on a
fixed port so the registered redirect URI stays stable.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import hmac
import html
import json
import os
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

import requests
from loguru import logger

from backend.paths import get_config_dir

LITTLE_TREE_AI_BASE_URL = "https://www.lt-api.site"
LITTLE_TREE_AI_CLIENT_ID = "DSgEdRgbraiHjnrwE2BP7Wna5MQGMUzF"
LITTLE_TREE_AI_REDIRECT_URI = (
    "http://127.0.0.1:47831/oauth/little-tree-wallpaper/callback"
)
LITTLE_TREE_AI_CALLBACK_HOST = "127.0.0.1"
LITTLE_TREE_AI_CALLBACK_PORT = 47831
LITTLE_TREE_AI_CALLBACK_PATH = "/oauth/little-tree-wallpaper/callback"
LITTLE_TREE_AI_SCOPES = (
    "profile models:read groups:read quota:read checkin:write relay:write offline_access"
)
LITTLE_TREE_AI_API_ROOT = f"{LITTLE_TREE_AI_BASE_URL}/v1"
LITTLE_TREE_AI_PROVIDER_ID = "little-tree-ai"

_AUTHORIZE_URL = f"{LITTLE_TREE_AI_BASE_URL}/oauth/authorize"
_TOKEN_URL = f"{LITTLE_TREE_AI_BASE_URL}/oauth/token"
_REVOKE_URL = f"{LITTLE_TREE_AI_BASE_URL}/oauth/revoke"
_USERINFO_URL = f"{LITTLE_TREE_AI_BASE_URL}/oauth/userinfo"
_AVATAR_URL = f"{LITTLE_TREE_AI_BASE_URL}/oauth/avatar"
_MODELS_URL = f"{LITTLE_TREE_AI_BASE_URL}/api/oauth2/models"
_QUOTA_URL = f"{LITTLE_TREE_AI_BASE_URL}/api/oauth2/quota"
_CHECKIN_URL = f"{LITTLE_TREE_AI_BASE_URL}/api/oauth2/checkin"
_LOGIN_TIMEOUT_SECONDS = 600


class _OAuthCallbackHandler(BaseHTTPRequestHandler):
    """Receive the one-shot browser callback and forward it to the service."""

    server_version = "LittleTreeWallpaperOAuth/1.0"

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        parsed = urlparse(self.path)
        if parsed.path != LITTLE_TREE_AI_CALLBACK_PATH:
            self._respond(False, "回调路径无效。")
            return
        service = getattr(self.server, "ltai_service", None)
        if service is None:
            self._respond(False, "登录服务不可用。")
            return
        params = parse_qs(parsed.query)
        ok, message = service.handle_callback(params)
        self._respond(ok, message)

    def log_message(self, format: str, *args: object) -> None:
        logger.debug("Little Tree AI callback: " + format, *args)

    def _respond(self, ok: bool, message: str) -> None:
        title = "登录成功" if ok else "登录失败"
        color = "#5b8c51" if ok else "#b44545"
        symbol = "✓" if ok else "!"
        body = (
            "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            f"<title>{title} · Little Tree AI</title></head>"
            "<body style='margin:0;min-height:100vh;display:flex;align-items:center;"
            "justify-content:center;background:#f7f4ed;color:#2f2b26;"
            "font-family:system-ui,-apple-system,Segoe UI,sans-serif'>"
            "<main style='width:min(440px,90vw);padding:32px;border-radius:16px;"
            "background:#fff;border:1px solid #e7e0d5;box-shadow:0 12px 40px rgba(42,33,20,.08)'>"
            f"<div style='width:44px;height:44px;border-radius:12px;background:{color};"
            "display:flex;align-items:center;justify-content:center;color:#fff;"
            f"font-size:24px;margin-bottom:16px'>{symbol}</div>"
            f"<h1 style='margin:0 0 8px;font-size:20px'>{title}</h1>"
            f"<p style='margin:0 0 20px;color:#75695d;line-height:1.6'>{html.escape(message)}</p>"
            "<p style='margin:0;font-size:13px;color:#9a8f82'>现在可以关闭此页面并返回小树壁纸。</p>"
            "</main></body></html>"
        )
        payload = body.encode("utf-8")
        self.send_response(200 if ok else 400)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)


class LittleTreeAIService:
    """Manage the Little Tree AI OAuth session and account data."""

    def __init__(self, token_path: Path | None = None) -> None:
        self.token_path = token_path or (get_config_dir() / "little_tree_ai.json")
        self._lock = threading.RLock()
        self._tokens: dict[str, Any] | None = None
        self._tokens_loaded = False
        self._callback_server: ThreadingHTTPServer | None = None
        self._pending_state = ""
        self._pending_verifier = ""
        self._login_status = "idle"
        self._login_message = ""
        self._login_started_at = 0.0
        self._status_cache: dict[str, Any] | None = None
        self._status_cache_at = 0.0

    # ------------------------------------------------------------------
    # OAuth flow
    # ------------------------------------------------------------------
    def start_login(self) -> dict[str, Any]:
        """Start a browser authorization flow and return its URL."""
        self._stop_callback_server(wait=True)
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(
            hashlib.sha256(verifier.encode("ascii")).digest()
        ).decode("ascii").rstrip("=")
        try:
            server = ThreadingHTTPServer(
                (LITTLE_TREE_AI_CALLBACK_HOST, LITTLE_TREE_AI_CALLBACK_PORT),
                _OAuthCallbackHandler,
            )
        except OSError as exc:
            raise ValueError(
                f"无法监听登录回调端口 {LITTLE_TREE_AI_CALLBACK_PORT}，"
                "请关闭占用该端口的程序后重试"
            ) from exc
        server.daemon_threads = True
        server.ltai_service = self  # type: ignore[attr-defined]
        with self._lock:
            self._callback_server = server
            self._pending_state = state
            self._pending_verifier = verifier
            self._login_status = "pending"
            self._login_message = "等待浏览器授权"
            self._login_started_at = time.time()
        threading.Thread(target=server.serve_forever, daemon=True, name="ltai-oauth-callback").start()
        query = urlencode(
            {
                "response_type": "code",
                "client_id": LITTLE_TREE_AI_CLIENT_ID,
                "redirect_uri": LITTLE_TREE_AI_REDIRECT_URI,
                "scope": LITTLE_TREE_AI_SCOPES,
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        authorization_url = f"{_AUTHORIZE_URL}?{query}"
        threading.Thread(
            target=webbrowser.open,
            args=(authorization_url,),
            daemon=True,
            name="ltai-oauth-browser",
        ).start()
        logger.info("Started Little Tree AI login flow")
        return {
            "authorization_url": authorization_url,
            "redirect_uri": LITTLE_TREE_AI_REDIRECT_URI,
            "expires_in": _LOGIN_TIMEOUT_SECONDS,
        }

    def handle_callback(self, params: dict[str, list[str]]) -> tuple[bool, str]:
        """Validate and exchange an authorization callback. Called by the local server."""
        with self._lock:
            expected_state = self._pending_state
            verifier = self._pending_verifier
            pending = self._login_status == "pending"
        if not pending:
            return False, "登录请求已结束或已过期，请回到应用重新发起登录。"
        state = (params.get("state") or [""])[0]
        if (
            not expected_state
            or not hmac.compare_digest(state.encode("utf-8"), expected_state.encode("utf-8"))
        ):
            self._set_login_error("回调校验失败，请重新登录。")
            return False, "回调校验失败，请重新登录。"
        error = (params.get("error") or [""])[0]
        if error:
            description = (params.get("error_description") or [""])[0]
            message = description or f"授权被拒绝（{error}）"
            self._set_login_error(message)
            return False, message
        code = (params.get("code") or [""])[0]
        if not code:
            self._set_login_error("回调缺少授权码。")
            return False, "回调缺少授权码。"
        try:
            tokens = self._exchange_code(code, verifier)
            self._save_tokens(tokens)
        except Exception as exc:  # noqa: BLE001 - shown on the callback page
            logger.error("Little Tree AI token exchange failed: {}", exc)
            self._set_login_error(str(exc))
            return False, str(exc)
        with self._lock:
            self._login_status = "authorized"
            self._login_message = "登录成功"
            self._pending_state = ""
            self._pending_verifier = ""
        self._invalidate_status_cache()
        self._stop_callback_server()
        logger.info("Little Tree AI login completed")
        return True, "已登录 Little Tree AI，账号信息将在应用内自动加载。"

    def login_state(self) -> dict[str, Any]:
        with self._lock:
            status = self._login_status
            message = self._login_message
            started_at = self._login_started_at
            if status == "pending" and started_at and time.time() - started_at > _LOGIN_TIMEOUT_SECONDS:
                status = "error"
                message = "登录等待超时，请重新发起登录。"
                self._login_status = status
                self._login_message = message
        if status == "error":
            self._stop_callback_server()
        return {
            "status": status,
            "message": message,
            "connected": self.is_authenticated(),
        }

    def logout(self) -> None:
        with self._lock:
            tokens = self._tokens if self._tokens_loaded else self._load_tokens()
        for token in (
            (tokens or {}).get("access_token", ""),
            (tokens or {}).get("refresh_token", ""),
        ):
            if token:
                try:
                    requests.post(
                        _REVOKE_URL,
                        data={"client_id": LITTLE_TREE_AI_CLIENT_ID, "token": token},
                        timeout=10,
                    )
                except requests.RequestException as exc:
                    logger.debug("Little Tree AI token revoke failed: {}", exc)
        self._clear_tokens()
        self._invalidate_status_cache()
        self._stop_callback_server(wait=True)
        with self._lock:
            self._login_status = "idle"
            self._login_message = ""

    def is_authenticated(self) -> bool:
        tokens = self._tokens if self._tokens_loaded else self._load_tokens()
        return bool(tokens and (tokens.get("access_token") or tokens.get("refresh_token")))

    # ------------------------------------------------------------------
    # Account data
    # ------------------------------------------------------------------
    def get_status(self, force: bool = False) -> dict[str, Any]:
        if not self.is_authenticated():
            self._invalidate_status_cache()
            return {
                "connected": False,
                "error": "",
                "redirect_uri": LITTLE_TREE_AI_REDIRECT_URI,
            }
        with self._lock:
            if (
                not force
                and self._status_cache is not None
                and time.time() - self._status_cache_at < 30
            ):
                return dict(self._status_cache)
        user: dict[str, Any] | None = None
        quota: dict[str, Any] | None = None
        checkin: dict[str, Any] | None = None
        errors: list[str] = []
        try:
            user = self.get_userinfo()
        except Exception as exc:  # noqa: BLE001 - show partial account data
            errors.append(f"账号：{exc}")
        try:
            quota = self.get_quota()
        except Exception as exc:  # noqa: BLE001
            errors.append(f"额度：{exc}")
        try:
            checkin = self.get_checkin()
        except Exception as exc:  # noqa: BLE001
            errors.append(f"签到：{exc}")
        result = {
            "connected": self.is_authenticated(),
            "user": user,
            "quota": quota,
            "checkin": checkin,
            "error": "；".join(errors),
            "redirect_uri": LITTLE_TREE_AI_REDIRECT_URI,
        }
        with self._lock:
            self._status_cache = dict(result)
            self._status_cache_at = time.time()
        return result

    def get_userinfo(self) -> dict[str, Any]:
        payload = self._request("GET", _USERINFO_URL)
        return payload if isinstance(payload, dict) else {}

    def get_avatar(self) -> dict[str, str] | None:
        """Return the account avatar as a data URL, or ``None`` when absent."""
        access_token = self._access_token()
        response = self._send_avatar(access_token)
        if response.status_code == 401:
            access_token = self._refresh_access_token()
            response = self._send_avatar(access_token)
        if response.status_code == 404:
            return None
        if response.status_code >= 400:
            raise ValueError(f"读取 Little Tree AI 头像失败 (HTTP {response.status_code})")
        content_type = (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if not content_type.startswith("image/"):
            return None
        body = response.content
        if not body:
            return None
        if len(body) > 2 * 1024 * 1024:
            raise ValueError("Little Tree AI 头像文件过大")
        return {
            "data_url": f"data:{content_type};base64,{base64.b64encode(body).decode('ascii')}",
        }

    @staticmethod
    def _send_avatar(access_token: str) -> requests.Response:
        try:
            return requests.get(
                _AVATAR_URL,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Accept": "image/*",
                },
                timeout=20,
            )
        except requests.RequestException as exc:
            raise ValueError(f"无法连接 Little Tree AI: {exc}") from exc

    def get_models(self, group: str | None = None) -> list[dict[str, Any]]:
        params = {"group": group} if group else None
        payload = self._request("GET", _MODELS_URL, params=params)
        entries = self._model_entries(payload)
        models: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in entries:
            if isinstance(item, str):
                model_id = item.strip()
                name = model_id
                endpoints: list[str] = []
                extra: dict[str, Any] = {}
            elif isinstance(item, dict):
                model_id = str(
                    item.get("id") or item.get("model") or item.get("model_name") or item.get("name") or ""
                ).strip()
                name = str(item.get("name") or item.get("display_name") or model_id).strip()
                raw_endpoints = (
                    item.get("supported_endpoint_types")
                    or item.get("supported_endpoints")
                    or item.get("endpoints")
                    or item.get("endpoint_types")
                    or []
                )
                if isinstance(raw_endpoints, str):
                    endpoints = [raw_endpoints]
                elif isinstance(raw_endpoints, list):
                    endpoints = [str(value) for value in raw_endpoints]
                else:
                    endpoints = []
                extra = {
                    "type": item.get("type"),
                }
            else:
                continue
            if not model_id or model_id in seen:
                continue
            seen.add(model_id)
            endpoint_text = " ".join(endpoints).lower()
            type_text = str(extra.get("type") or "").lower()
            image_capable = (
                "image" in endpoint_text
                or "image" in type_text
                or "image" in model_id.lower()
                or any(
                    marker in model_id.lower()
                    for marker in (
                        "dall-e", "flux", "stable-diffusion", "sdxl", "seedream",
                        "ideogram", "recraft", "nano-banana", "qwen-image",
                        "playground", "kandinsky", "wanx", "grok-imagine",
                    )
                )
            )
            models.append({
                "id": model_id,
                "name": name or model_id,
                "image": image_capable,
            })
        return models

    def get_quota(self) -> dict[str, Any]:
        payload = self._request("GET", _QUOTA_URL)
        return self._unwrap_data(payload)

    def get_checkin(self, lang: str = "zh") -> dict[str, Any]:
        payload = self._request("GET", _CHECKIN_URL, params={"lang": lang})
        return self._unwrap_data(payload)

    def checkin(self, lang: str = "zh") -> dict[str, Any]:
        payload = self._request("POST", _CHECKIN_URL, params={"lang": lang})
        self._invalidate_status_cache()
        return self._unwrap_data(payload)

    def generate_image(self, options: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(options, dict):
            raise ValueError("生成参数无效")
        prompt = str(options.get("prompt") or "").strip()
        model = str(options.get("model") or "").strip()
        if not prompt:
            raise ValueError("提示词不能为空")
        if not model:
            raise ValueError("请选择 Little Tree AI 模型")
        body: dict[str, Any] = {"model": model, "prompt": prompt}
        for key in ("size", "quality", "response_format", "negative_prompt", "seed"):
            value = options.get(key)
            if value not in (None, ""):
                body[key] = value
        if "n" in options:
            try:
                body["n"] = max(1, min(8, int(options["n"])))
            except (TypeError, ValueError):
                body["n"] = 1
        payload = self._request(
            "POST",
            f"{LITTLE_TREE_AI_API_ROOT}/images/generations",
            json_body=body,
            timeout=(15, 300),
        )
        if isinstance(payload, dict) and payload.get("error"):
            error = payload["error"]
            message = error.get("message") if isinstance(error, dict) else str(error)
            raise ValueError(message or "Little Tree AI 生成失败")
        if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
            raise ValueError("Little Tree AI 未返回图片数据")
        return payload

    # ------------------------------------------------------------------
    # Token management
    # ------------------------------------------------------------------
    def _load_tokens(self) -> dict[str, Any] | None:
        with self._lock:
            if self._tokens_loaded:
                return self._tokens
            self._tokens_loaded = True
            try:
                data = json.loads(self.token_path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                self._tokens = None
                return None
            self._tokens = data if isinstance(data, dict) else None
            return self._tokens

    def _save_tokens(self, payload: dict[str, Any]) -> None:
        access_token = str(payload.get("access_token") or "").strip()
        if not access_token:
            raise ValueError("Little Tree AI 未返回 access token")
        try:
            expires_in = int(payload.get("expires_in") or 3600)
        except (TypeError, ValueError):
            expires_in = 3600
        tokens = {
            "access_token": access_token,
            "refresh_token": str(payload.get("refresh_token") or "").strip(),
            "token_type": str(payload.get("token_type") or "Bearer"),
            "scope": str(payload.get("scope") or LITTLE_TREE_AI_SCOPES),
            "expires_at": time.time() + max(60, expires_in),
        }
        with self._lock:
            self._tokens = tokens
            self._tokens_loaded = True
            self.token_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.token_path.with_name(self.token_path.name + ".tmp")
            temporary.write_text(json.dumps(tokens, ensure_ascii=False, indent=2), encoding="utf-8")
            with contextlib.suppress(OSError):
                os.chmod(temporary, 0o600)
            os.replace(temporary, self.token_path)

    def _clear_tokens(self) -> None:
        with self._lock:
            self._tokens = None
            self._tokens_loaded = True
            try:
                self.token_path.unlink(missing_ok=True)
            except OSError as exc:
                logger.warning("Failed to remove Little Tree AI token file: {}", exc)

    def _access_token(self) -> str:
        tokens = self._load_tokens()
        if not tokens:
            raise ValueError("请先登录 Little Tree AI 账号")
        access_token = str(tokens.get("access_token") or "").strip()
        try:
            expires_at = float(tokens.get("expires_at") or 0)
        except (TypeError, ValueError):
            expires_at = 0
        if access_token and expires_at > time.time() + 30:
            return access_token
        return self._refresh_access_token()

    def _refresh_access_token(self) -> str:
        tokens = self._load_tokens()
        refresh_token = str((tokens or {}).get("refresh_token") or "").strip()
        if not refresh_token:
            self._clear_tokens()
            raise ValueError("Little Tree AI 登录已过期，请重新登录")
        try:
            payload = self._post_token({
                "grant_type": "refresh_token",
                "client_id": LITTLE_TREE_AI_CLIENT_ID,
                "refresh_token": refresh_token,
            })
            self._save_tokens(payload)
        except Exception as exc:
            logger.warning("Little Tree AI token refresh failed: {}", exc)
            self._clear_tokens()
            raise ValueError("Little Tree AI 登录已过期，请重新登录") from exc
        return str(payload.get("access_token") or "")

    def _exchange_code(self, code: str, verifier: str) -> dict[str, Any]:
        return self._post_token({
            "grant_type": "authorization_code",
            "client_id": LITTLE_TREE_AI_CLIENT_ID,
            "code": code,
            "redirect_uri": LITTLE_TREE_AI_REDIRECT_URI,
            "code_verifier": verifier,
        })

    def _post_token(self, data: dict[str, str]) -> dict[str, Any]:
        try:
            response = requests.post(
                _TOKEN_URL,
                data=data,
                headers={"Accept": "application/json"},
                timeout=20,
            )
        except requests.RequestException as exc:
            raise ValueError(f"无法连接 Little Tree AI 登录服务: {exc}") from exc
        payload: Any = {}
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        if response.status_code >= 400:
            message = self._error_message(payload) or f"HTTP {response.status_code}"
            raise ValueError(f"Little Tree AI 登录失败: {message}")
        if not isinstance(payload, dict):
            raise ValueError("Little Tree AI 登录服务返回了无效数据")
        return payload

    def _request(
        self,
        method: str,
        url: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        timeout: Any = 30,
    ) -> Any:
        access_token = self._access_token()
        response = self._send(method, url, access_token, params, json_body, timeout)
        if response.status_code == 401:
            access_token = self._refresh_access_token()
            response = self._send(method, url, access_token, params, json_body, timeout)
        if response.status_code == 401:
            self._clear_tokens()
            raise ValueError("Little Tree AI 登录已过期，请重新登录")
        payload: Any = {}
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        if response.status_code >= 400:
            message = self._error_message(payload) or f"HTTP {response.status_code}"
            raise ValueError(f"Little Tree AI 请求失败: {message}")
        return payload

    @staticmethod
    def _send(
        method: str,
        url: str,
        access_token: str,
        params: dict[str, Any] | None,
        json_body: dict[str, Any] | None,
        timeout: Any,
    ) -> requests.Response:
        try:
            return requests.request(
                method,
                url,
                params=params,
                json=json_body,
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Accept": "application/json",
                },
                timeout=timeout,
            )
        except requests.RequestException as exc:
            raise ValueError(f"无法连接 Little Tree AI: {exc}") from exc

    @staticmethod
    def _error_message(payload: Any) -> str:
        if not isinstance(payload, dict):
            return ""
        for key in ("error_description", "message", "detail"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
        error = payload.get("error")
        if isinstance(error, str) and error.strip():
            return error.strip()
        if isinstance(error, dict):
            message = error.get("message")
            if isinstance(message, str) and message.strip():
                return message.strip()
        return ""

    @staticmethod
    def _unwrap_data(payload: Any) -> dict[str, Any]:
        if isinstance(payload, dict):
            data = payload.get("data")
            if isinstance(data, dict):
                return data
            return payload
        return {}

    @classmethod
    def _extract_list(cls, payload: Any) -> list[Any]:
        if isinstance(payload, list):
            return payload
        if not isinstance(payload, dict):
            return []
        for key in ("data", "models", "groups", "result", "items"):
            value = payload.get(key)
            if isinstance(value, list):
                return value
            if isinstance(value, dict):
                nested = cls._extract_list(value)
                if nested:
                    return nested
        return []

    @classmethod
    def _model_entries(cls, payload: Any) -> list[Any]:
        """Flatten ``[{group, models: [...]}]`` style responses when present."""
        entries = cls._extract_list(payload)
        flattened: list[Any] = []
        for item in entries:
            if (
                isinstance(item, dict)
                and isinstance(item.get("models"), list)
                and not (item.get("id") or item.get("model") or item.get("model_name"))
            ):
                flattened.extend(item["models"])
            else:
                flattened.append(item)
        return flattened

    # ------------------------------------------------------------------
    # Callback server lifecycle
    # ------------------------------------------------------------------
    def _invalidate_status_cache(self) -> None:
        with self._lock:
            self._status_cache = None
            self._status_cache_at = 0.0

    def _set_login_error(self, message: str) -> None:
        with self._lock:
            self._login_status = "error"
            self._login_message = message
            self._pending_state = ""
            self._pending_verifier = ""

    def _stop_callback_server(self, wait: bool = False) -> None:
        with self._lock:
            server = self._callback_server
            self._callback_server = None
        if server is None:
            return

        def close() -> None:
            try:
                server.shutdown()
            finally:
                server.server_close()

        if wait:
            close()
        else:
            threading.Thread(target=close, daemon=True, name="ltai-oauth-shutdown").start()
