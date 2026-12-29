"""Finds the session of every API request and refuses those without one.

A plain ASGI middleware and not a FastAPI dependency: FastAPI reads the whole
body, e.g. an upload of 300 MB, before it asks its dependencies.
"""

import logging
from http.cookies import CookieError, SimpleCookie
from urllib.parse import urlsplit

from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from starlette.datastructures import Headers, MutableHeaders

from app import database
from app.services import auth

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


def _refusal(path: str, headers: Headers) -> JSONResponse:
    error = auth.not_signed_in()
    status = error.status
    # Scio up to 0.20 drops a rating for good after a 401, but keeps it after a
    # 503. An installed app can still show such a version once after an update.
    if path.endswith("/review") and "x-scio-client" not in headers:
        status = 503
    return JSONResponse(
        {"detail": error.message, "code": error.code},
        status_code=status,
        headers={"Cache-Control": "no-store"},
    )


class AuthMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        path = scope["path"]
        token = session_token(headers)
        found = None
        if token and (scope["method"], path) != ("GET", "/api/health"):
            try:
                async with database.async_session() as db:
                    found = await auth.resolve(db, token)
            except SQLAlchemyError:
                if auth.SIGN_IN_REQUIRED:
                    raise
                # Everything works without signing in, so this must not break it
                logger.warning("The session could not be read", exc_info=True)
        signed_in, extended = found or (None, False)
        scope.setdefault("state", {})["signed_in"] = signed_in

        if (
            auth.SIGN_IN_REQUIRED
            and signed_in is None
            and (scope["method"], path) not in OPEN_ROUTES
        ):
            await _refusal(path, headers)(scope, receive, send)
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
