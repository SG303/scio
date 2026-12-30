from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth_middleware import browser_is_secure, session_cookie
from app.database import get_db
from app.schemas.auth import (
    ApiKeyCreate,
    ApiKeyCreated,
    ApiKeyInfo,
    ChangePasswordRequest,
    SessionInfo,
    SetupRequest,
    SignInRequest,
)
from app.services import api_keys, auth

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def current_session(request: Request) -> auth.SignedIn:
    signed_in = request.state.signed_in
    if signed_in is None:
        raise auth.not_signed_in()
    return signed_in


async def _signed_in(
    request: Request, response: Response, db: AsyncSession, token: str
) -> SessionInfo:
    """The answer to a sign-in; a session this browser already had ends."""
    if request.state.signed_in is not None:
        await auth.end_session(db, request.state.signed_in)
    secure = bool(browser_is_secure(request.headers))
    response.headers["Set-Cookie"] = session_cookie(token, secure=secure)
    signed_in, _ = await auth.resolve(db, token)
    return SessionInfo(**await auth.describe(db, signed_in))


@router.get("/session", response_model=SessionInfo)
async def get_session(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return SessionInfo(**await auth.describe(db, request.state.signed_in))


@router.post("/setup", response_model=SessionInfo, status_code=201)
async def set_up(
    data: SetupRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)
):
    """Create the account with the one-time code from the server."""
    token = await auth.set_up(db, _client(request), **data.model_dump())
    return await _signed_in(request, response, db, token)


@router.post("/login", response_model=SessionInfo)
async def sign_in(
    data: SignInRequest, request: Request, response: Response, db: AsyncSession = Depends(get_db)
):
    token = await auth.sign_in(db, _client(request), **data.model_dump())
    return await _signed_in(request, response, db, token)


@router.post("/logout", status_code=204)
async def sign_out(
    request: Request,
    signed_in: auth.SignedIn = Depends(current_session),
    db: AsyncSession = Depends(get_db),
):
    await auth.end_session(db, signed_in)
    secure = bool(browser_is_secure(request.headers))
    return Response(
        status_code=204,
        headers={
            "Set-Cookie": session_cookie("", secure=secure, max_age=0),
            # The pictures of lecture notes the browser keeps
            "Clear-Site-Data": '"cache"',
        },
    )


@router.post("/password", response_model=SessionInfo)
async def change_password(
    data: ChangePasswordRequest,
    request: Request,
    signed_in: auth.SignedIn = Depends(current_session),
    db: AsyncSession = Depends(get_db),
):
    """Change the password; all other devices are signed out."""
    await auth.change_password(db, _client(request), signed_in, **data.model_dump())
    return SessionInfo(**await auth.describe(db, signed_in))


@router.delete("/sessions/others", response_model=SessionInfo)
async def sign_out_others(
    signed_in: auth.SignedIn = Depends(current_session), db: AsyncSession = Depends(get_db)
):
    await auth.end_other_sessions(db, signed_in)
    return SessionInfo(**await auth.describe(db, signed_in))


@router.get("/keys", response_model=list[ApiKeyInfo])
async def list_keys(
    signed_in: auth.SignedIn = Depends(current_session), db: AsyncSession = Depends(get_db)
):
    return await api_keys.list_keys(db)


@router.post("/keys", response_model=ApiKeyCreated, status_code=201)
async def create_key(
    data: ApiKeyCreate,
    response: Response,
    signed_in: auth.SignedIn = Depends(current_session),
    db: AsyncSession = Depends(get_db),
):
    """Create a key for another program. The answer is the only place that shows it."""
    row, key = await api_keys.create_key(db, signed_in, data.name)
    response.headers["Cache-Control"] = "no-store"
    return ApiKeyCreated(**ApiKeyInfo.model_validate(row).model_dump(), key=key)


@router.delete("/keys/{key_id}", status_code=204)
async def revoke_key(
    key_id: int,
    signed_in: auth.SignedIn = Depends(current_session),
    db: AsyncSession = Depends(get_db),
):
    await api_keys.revoke_key(db, key_id)
