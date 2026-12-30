"""Finds out who sends an API request and refuses what they may not do.

A plain ASGI middleware and not a FastAPI dependency: FastAPI reads the whole
body, e.g. an upload of 300 MB, before it asks its dependencies.
"""

import logging
import re
from http.cookies import CookieError, SimpleCookie
from urllib.parse import urlsplit

from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from starlette.datastructures import Headers, MutableHeaders

from app import database
from app.services import api_keys, auth

logger = logging.getLogger(__name__)

# Own name per app: cookies are shared between all ports of a host
SESSION_COOKIE = "scio_session"
# The longest time browsers accept; when a session ends is decided on the server
COOKIE_MAX_AGE = 400 * 24 * 60 * 60

# Reachable without signing in; everything else under /api/ is closed
OPEN_ROUTES = {
    ("GET", "/api/health"),
    ("GET", "/api/auth/session"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/setup"),
}


OPENAPI = "/openapi.json"

# What an API key may read, by the path in the router: life-hub needs the first
# three, the Obsidian plugin the lecture notes. Other programs rely on these
# answers, so fields are only added. A key reaches nothing else.
KEY_ROUTES = {
    "/api/flashcards/streak",
    "/api/flashcards/decks",
    "/api/subjects",
    "/api/subjects/{subject_id}/lectures",
    "/api/lectures/{lecture_id}",
    "/api/lectures/{lecture_id}/images/{name}",
    OPENAPI,
}
_KEY_PATHS = re.compile("|".join(re.sub(r"{\w+}", "[^/]+", path) for path in sorted(KEY_ROUTES)))


def _may_use_key(method: str, path: str) -> bool:
    return method in ("GET", "HEAD") and _KEY_PATHS.fullmatch(path) is not None


def bearer_token(headers: Headers) -> str | None:
    """The key of `Authorization: Bearer`: empty when none follows the word,
    None when the request has no such header (a proxy may add Basic)."""
    scheme, _, key = headers.get("authorization", "").strip().partition(" ")
    return key.strip() if scheme.lower() == "bearer" else None


def browser_is_secure(headers: Headers) -> bool | None:
    """Whether the browser uses HTTPS, whatever the proxy says; None if unknown."""
    for name in ("origin", "referer"):
        parts = urlsplit(headers.get(name, ""))
        if parts.netloc and parts.netloc == headers.get("host"):
            return parts.scheme == "https"
    return None


def session_cookie(token: str, *, secure: bool, max_age: int = COOKIE_MAX_AGE) -> str:
    """Over plain HTTP a browser would drop a Secure cookie."""
    parts = [f"{SESSION_COOKIE}={token}", "Path=/", f"Max-Age={max_age}", "HttpOnly"]
    parts.append("SameSite=Lax")
    return "; ".join([*parts, "Secure"] if secure else parts)


def session_token(headers: Headers) -> str | None:
    try:
        cookie = SimpleCookie(headers.get("cookie", "")).get(SESSION_COOKIE)
    except CookieError:
        return None
    return cookie.value if cookie and cookie.value else None


def _answer(error: auth.AuthError, status: int | None = None) -> JSONResponse:
    return JSONResponse(
        {"detail": error.message, "code": error.code},
        status_code=status or error.status,
        headers={"Cache-Control": "no-store"},
    )


class AuthMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        path = scope.get("path", "")
        if scope["type"] != "http" or not (path.startswith("/api/") or path == OPENAPI):
            await self.app(scope, receive, send)
            return

        method = scope["method"]
        headers = Headers(scope=scope)
        state = scope.setdefault("state", {})
        state["signed_in"] = None
        is_open = (method, path) in OPEN_ROUTES

        # When a key comes along only the key counts, not the cookie
        key = bearer_token(headers)
        if key is not None:
            if not is_open and (refused := await self._refuse_key(key, method, path)):
                await _answer(refused)(scope, receive, send)
            else:
                await self.app(scope, receive, send)
            return

        token = session_token(headers)
        extended = False
        if token and path != "/api/health":
            state["signed_in"], extended = await self._session(token)

        if auth.SIGN_IN_REQUIRED and state["signed_in"] is None and not is_open:
            # Scio up to 0.20 drops a rating for good after a 401, but keeps it
            # after a 503. An installed app can still show such a version once
            # after an update.
            old_client = path.endswith("/review") and "x-scio-client" not in headers
            answer = _answer(auth.not_signed_in(), 503 if old_client else None)
            await answer(scope, receive, send)
            return

        secure = browser_is_secure(headers)
        if not extended or secure is None:
            await self.app(scope, receive, send)
            return

        async def send_with_cookie(message) -> None:
            if message["type"] == "http.response.start":
                answer = MutableHeaders(scope=message)
                # Signing in or out sets its own
                if "set-cookie" not in answer:
                    answer.append("Set-Cookie", session_cookie(token, secure=secure))
            await send(message)

        await self.app(scope, receive, send_with_cookie)

    async def _refuse_key(self, key: str, method: str, path: str) -> auth.AuthError | None:
        async with database.async_session() as db:
            valid = bool(key) and await api_keys.use_key(db, key)
        if not valid:
            return auth.AuthError(401, "invalid_key", "The API key is wrong or revoked.")
        if not _may_use_key(method, path):
            return auth.AuthError(403, "session_required", "An API key cannot be used here.")
        return None

    async def _session(self, token: str) -> tuple[auth.SignedIn | None, bool]:
        try:
            async with database.async_session() as db:
                return await auth.resolve(db, token) or (None, False)
        except SQLAlchemyError:
            if auth.SIGN_IN_REQUIRED:
                raise
            # Everything works without signing in, so this must not break it
            logger.warning("The session could not be read", exc_info=True)
            return None, False
