"""Keys with which other programs (life-hub, the Obsidian plugin) read from Scio.

One kind only: no program writes, so there is no level to choose. Which routes
a key may use is decided in auth_middleware.py.
"""

import hashlib
import logging
import secrets
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApiKey, utc_now
from app.services import auth
from app.services.study_day import as_utc

logger = logging.getLogger(__name__)

KEY_PREFIX = "scio_"
# More than anybody needs; a limit so the list stays one
MAX_KEYS = 30
# last_used_at is written at most this often
USED_EVERY = timedelta(minutes=1)


def _hash(key: str) -> str:
    # 256 random bits: a plain hash is enough, there is nothing to guess
    return hashlib.sha256(key.encode()).hexdigest()


async def list_keys(db: AsyncSession) -> list[ApiKey]:
    return list((await db.execute(select(ApiKey).order_by(ApiKey.id))).scalars())


async def create_key(db: AsyncSession, signed_in: auth.SignedIn, name: str) -> tuple[ApiKey, str]:
    """Create a key and return it, the only time it can be read."""
    key = KEY_PREFIX + secrets.token_urlsafe(32)
    row = ApiKey(name=name, key_hash=_hash(key), created_at=utc_now())
    db.add(row)
    # Takes the write lock first, so the two checks below cannot be outrun
    await db.flush()
    if not await auth.is_active(db, signed_in):
        await db.rollback()
        raise auth.not_signed_in()
    if await db.scalar(select(func.count()).select_from(ApiKey)) > MAX_KEYS:
        await db.rollback()
        raise auth.AuthError(
            409, "too_many_keys", f"There are already {MAX_KEYS} keys. Revoke one first."
        )
    await db.commit()
    logger.info("API key created")
    return row, key


async def revoke_key(db: AsyncSession, key_id: int) -> None:
    """The key stops working at once."""
    deleted = await db.execute(delete(ApiKey).where(ApiKey.id == key_id))
    await db.commit()
    if deleted.rowcount != 1:
        raise auth.AuthError(404, "key_not_found", "This key no longer exists.")
    logger.info("API key revoked")


async def use_key(db: AsyncSession, key: str, now: datetime | None = None) -> bool:
    """Whether a key sent with a request is valid. Notes the time of use."""
    now = now or utc_now()
    row = (
        await db.execute(
            select(ApiKey.id, ApiKey.last_used_at).where(ApiKey.key_hash == _hash(key))
        )
    ).first()
    if row is None:
        return False
    key_id, last_used_at = row
    if last_used_at is None or now - as_utc(last_used_at) >= USED_EVERY:
        try:
            await db.execute(update(ApiKey).where(ApiKey.id == key_id).values(last_used_at=now))
            await db.commit()
        except SQLAlchemyError:
            # Only the time of use is lost, the program gets its answer
            logger.warning("The use of an API key could not be noted", exc_info=True)
    return True
