"""One-time code that proves access to the server when the account is created.

It lives in memory and in a file next to the database that only its owner can
read. It is a secret: the log names the path, never the code.
"""

import hmac
import os
import secrets
from pathlib import Path

FILE_NAME = "setup-code"
# Without characters that are easily confused (0/O, 1/I/L)
_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


class SetupCode:
    def __init__(self) -> None:
        self._code: str | None = None
        self._file: Path | None = None

    def create(self, database_path: str) -> Path:
        """Write a fresh code and return the path of the file."""
        self.remove(database_path)
        code = "".join(secrets.choice(_ALPHABET) for _ in range(8))
        file = self._file
        # O_EXCL: a new file, so the mode applies and nothing is written through
        descriptor = os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w") as handle:
            handle.write(f"{code[:4]}-{code[4:]}\n")
        self._code = code
        return file

    def matches(self, entered: str) -> bool:
        """Case, spaces and hyphens do not matter."""
        normalized = "".join(char for char in entered.upper() if char.isalnum())
        return self._code is not None and hmac.compare_digest(
            normalized.encode(), self._code.encode()
        )

    def remove(self, database_path: str | None = None) -> None:
        """The code stops counting at once, even if the file cannot be deleted."""
        self._code = None
        if database_path is not None:
            self._file = Path(database_path).resolve().parent / FILE_NAME
        if self._file is not None:
            self._file.unlink(missing_ok=True)
