"""The one account, its sessions and the first setup.

Pattern shared with life-hub (src/modules/auth) and batzen; the reasons are in
docs/architecture.md, "Signing in".
"""

import hashlib
import logging
import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuthSession, Setting, User, utc_now
from app.services.passwords import (
    PASSWORD_MAX,
    PASSWORD_MIN,
    Attempts,
    hash_password,
    verify_password,
)
from app.services.setup_code import SetupCode
from app.services.startup import LANGUAGE_KEY
from app.services.study_day import as_utc

logger = logging.getLogger(__name__)

# Until the owner says otherwise, Scio can be used without signing in (see
# "Adding login and keys to an existing app" in the app standard). Not a
# setting: once it is True, nobody can switch it off by accident.
SIGN_IN_REQUIRED = False

# A session ends after this long without use
SESSION_DAYS = 90

setup_code = SetupCode()
attempts = Attempts()


class AuthError(Exception):
    """An answer with a code for the UI, next to the message."""

    def __init__(self, status: int, code: str, message: str, **params: object) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.params = params


@dataclass(frozen=True)
class SignedIn:
    """The session of a request."""

    session_id: str
    user_id: int
    username: str


def not_signed_in() -> AuthError:
    return AuthError(401, "not_signed_in", "You are not signed in.")


def _session_id(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _normalize_username(username: str) -> str:
    return username.strip().lower()


def _check_password(password: str) -> None:
    if len(password) < PASSWORD_MIN:
        raise AuthError(
            400,
            "invalid_password",
            f"The password needs at least {PASSWORD_MIN} characters.",
            min=PASSWORD_MIN,
        )
    if len(password) > PASSWORD_MAX:
        raise AuthError(
            400,
            "invalid_password",
            f"The password can have at most {PASSWORD_MAX} characters.",
            max=PASSWORD_MAX,
        )


def _take_attempt(keys: list[str]) -> None:
    wait = attempts.take(keys)
    if wait:
        raise AuthError(
            429,
            "too_many_attempts",
            f"Too many wrong attempts. Try again in {wait} seconds.",
            seconds=wait,
        )


async def _user(db: AsyncSession) -> User | None:
    return (await db.execute(select(User))).scalar_one_or_none()


async def prepare_setup(db: AsyncSession, database_path: str) -> None:
    """At startup: offer a setup code while no account exists."""
    if await _user(db):
        setup_code.remove(database_path)
        return
    # Only the path: the code is a secret and logs must not contain any
    logger.info("No account yet, the setup code is in %s", setup_code.create(database_path))


async def describe(db: AsyncSession, signed_in: SignedIn | None) -> dict:
    """What the UI needs to know, see schemas.auth.SessionInfo."""
    language = await db.scalar(select(Setting.value).where(Setting.key == LANGUAGE_KEY))
    info = {"required": SIGN_IN_REQUIRED, "default_language": language or None}
    if signed_in is None:
        return {**info, "state": "signed_out" if await _user(db) else "setup"}
    others = await db.scalar(
        select(func.count())
        .select_from(AuthSession)
        .where(AuthSession.id != signed_in.session_id, AuthSession.expires_at > utc_now())
    )
    return {
        **info,
        "state": "signed_in",
        "username": signed_in.username,
        "other_sessions": others,
    }


async def set_up(db: AsyncSession, client: str, *, code: str, username: str, password: str) -> str:
    """Create the account with the code from the server; the token of its first session."""
    exists = AuthError(409, "account_exists", "There is already an account. Sign in with it.")
    if await _user(db):
        raise exists
    username = _normalize_username(username)
    if not re.fullmatch(r"[a-z0-9._-]{2,32}", username):
        raise AuthError(
            400,
            "invalid_username",
            "The user name needs 2 to 32 characters: letters a-z, digits, dot, hyphen or underscore.",
        )
    _check_password(password)

    keys = [f"ip:{client}", "setup"]
    _take_attempt(keys)
    if not setup_code.matches(code):
        raise AuthError(400, "invalid_code", "The setup code is not correct.")
    attempts.clear(keys)

    password_hash = await hash_password(password)
    created = await db.execute(
        insert(User)
        .values(id=1, username=username, password_hash=password_hash)
        # The fixed ID lets only one of two simultaneous setups win
        .on_conflict_do_nothing()
    )
    if created.rowcount != 1:
        await db.rollback()
        raise exists
    token = await _create_session(db, 1)
    await db.commit()
    try:
        setup_code.remove()
    except OSError as error:
        # Already useless, and the next start tries again
        logger.warning("The setup code file could not be deleted: %s", error)
    logger.info("Account created")
    return token


# Compared against when the name is unknown, so both cases take the same time
_dummy_hash: str | None = None


async def _hash_of_nobody() -> str:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = await hash_password(secrets.token_hex(16))
    return _dummy_hash


async def sign_in(db: AsyncSession, client: str, *, username: str, password: str) -> str:
    """Check name and password; the token of a new session."""
    username = _normalize_username(username)
    keys = [f"ip:{client}", f"user:{username}"]
    _take_attempt(keys)
    user = await _user(db)
    known = user is not None and user.username == username
    stored = user.password_hash if known else await _hash_of_nobody()
    wrong = AuthError(400, "invalid_credentials", "User name or password is wrong.")
    if not await verify_password(password, stored) or not known:
        raise wrong
    # The password may have been changed or reset during the check: the session
    # is issued only while the checked hash is still the stored one. The update
    # takes the write lock, so both happen in one transaction.
    updated = await db.execute(
        update(User)
        .where(User.id == 1, User.password_hash == stored)
        .values(last_login_at=utc_now())
        .execution_options(synchronize_session=False)
    )
    if updated.rowcount != 1:
        await db.rollback()
        raise wrong
    token = await _create_session(db, 1)
    await db.commit()
    attempts.clear(keys)
    return token


async def change_password(
    db: AsyncSession, client: str, signed_in: SignedIn, *, current: str, password: str
) -> None:
    """Check the current password, set the new one and sign out all other devices."""
    _check_password(password)
    keys = [f"ip:{client}", f"user:{signed_in.username}"]
    _take_attempt(keys)
    user = await _user(db)
    stored = user.password_hash if user else await _hash_of_nobody()
    wrong = AuthError(400, "wrong_password", "The current password is wrong.")
    if not await verify_password(current, stored):
        raise wrong
    password_hash = await hash_password(password)
    # As in `sign_in`: another change, a reset or a sign-out may win meanwhile
    updated = await db.execute(
        update(User)
        .where(User.id == 1, User.password_hash == stored)
        .values(password_hash=password_hash)
        .execution_options(synchronize_session=False)
    )
    if updated.rowcount != 1:
        await db.rollback()
        raise wrong
    if not await is_active(db, signed_in):
        await db.rollback()
        raise not_signed_in()
    await db.execute(delete(AuthSession).where(AuthSession.id != signed_in.session_id))
    await db.commit()
    attempts.clear(keys)
    logger.info("Password changed")


async def account_name(db: AsyncSession) -> str | None:
    user = await _user(db)
    return user.username if user else None


async def reset_password(db: AsyncSession, password: str) -> None:
    """Set the password without knowing the old one and sign out every device."""
    _check_password(password)
    password_hash = await hash_password(password)
    await db.execute(update(User).values(password_hash=password_hash))
    await db.execute(delete(AuthSession))
    await db.commit()


async def _create_session(db: AsyncSession, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = utc_now()
    await db.execute(delete(AuthSession).where(AuthSession.expires_at <= now))
    db.add(
        AuthSession(
            id=_session_id(token),
            user_id=user_id,
            created_at=now,
            expires_at=now + timedelta(days=SESSION_DAYS),
        )
    )
    return token


async def resolve(
    db: AsyncSession, token: str, now: datetime | None = None
) -> tuple[SignedIn, bool] | None:
    """The session of a cookie, and whether it was extended just now.

    Using a session extends it, at most once a day to avoid constant writes.
    """
    now = now or utc_now()
    row = (
        await db.execute(
            select(AuthSession.id, AuthSession.expires_at, User.id, User.username)
            .join(User, User.id == AuthSession.user_id)
            .where(AuthSession.id == _session_id(token), AuthSession.expires_at > now)
        )
    ).first()
    if row is None:
        return None
    session_id, expires_at, user_id, username = row
    extend = as_utc(expires_at) < now + timedelta(days=SESSION_DAYS - 1)
    if extend:
        await db.execute(
            update(AuthSession)
            .where(AuthSession.id == session_id)
            .values(expires_at=now + timedelta(days=SESSION_DAYS))
        )
        await db.commit()
    return SignedIn(session_id, user_id, username), extend


async def is_active(db: AsyncSession, signed_in: SignedIn) -> bool:
    """Whether the session still counts; it may have ended since the request was read."""
    found = await db.scalar(
        select(AuthSession.id).where(
            AuthSession.id == signed_in.session_id, AuthSession.expires_at > utc_now()
        )
    )
    return found is not None


async def end_session(db: AsyncSession, signed_in: SignedIn) -> None:
    await db.execute(delete(AuthSession).where(AuthSession.id == signed_in.session_id))
    await db.commit()


async def end_other_sessions(db: AsyncSession, signed_in: SignedIn) -> None:
    await db.execute(delete(AuthSession).where(AuthSession.id != signed_in.session_id))
    await db.commit()
