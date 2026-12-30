"""Password hashes and the brake on guessing them."""

import asyncio
import base64
import hashlib
import hmac
import secrets
import time

PASSWORD_MIN = 10
PASSWORD_MAX = 200

_N, _R, _P, _KEYLEN = 16384, 8, 1, 64


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int, length: int) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=length)


async def hash_password(password: str) -> str:
    """`scrypt$N$r$p$<salt base64>$<hash base64>`, the same in all SG303 apps."""
    salt = secrets.token_bytes(16)
    digest = await asyncio.to_thread(_scrypt, password, salt, _N, _R, _P, _KEYLEN)
    encoded = [base64.b64encode(part).decode() for part in (salt, digest)]
    return "$".join(["scrypt", str(_N), str(_R), str(_P), *encoded])


async def verify_password(password: str, stored: str) -> bool:
    _, n, r, p, salt, digest = stored.split("$")
    expected = base64.b64decode(digest)
    actual = await asyncio.to_thread(
        _scrypt, password, base64.b64decode(salt), int(n), int(r), int(p), len(expected)
    )
    return hmac.compare_digest(actual, expected)


class Attempts:
    """Five wrong attempts lock a key (an address, a name) for a minute."""

    MAX_FAILURES = 5
    LOCK_SECONDS = 60
    FORGET_SECONDS = 15 * 60
    # So a flood of addresses or names cannot fill the memory
    MAX_KEYS = 10_000

    def __init__(self) -> None:
        # key -> (failures, locked until, last attempt); oldest attempt first
        self._failures: dict[str, tuple[int, float, float]] = {}

    def take(self, keys: list[str], now: float | None = None) -> int:
        """Count an attempt *before* the secret is checked, so that parallel
        requests cannot slip past the limit.

        Returns the seconds until the next attempt is allowed (then nothing is
        counted), or 0. After a correct secret, `clear` takes it back.
        """
        now = time.monotonic() if now is None else now
        wait = max(self._locked_for(key, now) for key in keys)
        if wait:
            return wait
        for key in keys:
            count = self._failures.pop(key, (0, 0.0, 0.0))[0] + 1
            locked_until = now + self.LOCK_SECONDS if count >= self.MAX_FAILURES else 0.0
            self._failures[key] = (0 if locked_until else count, locked_until, now)
        while len(self._failures) > self.MAX_KEYS:
            del self._failures[next(iter(self._failures))]
        return 0

    def clear(self, keys: list[str]) -> None:
        for key in keys:
            self._failures.pop(key, None)

    def _locked_for(self, key: str, now: float) -> int:
        _, locked_until, last = self._failures.get(key, (0, 0.0, now))
        if locked_until > now:
            return int(locked_until - now) + 1
        if locked_until or now - last > self.FORGET_SECONDS:
            self._failures.pop(key, None)
        return 0
