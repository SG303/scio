"""What has to be right before Scio touches its data at startup.

- `check_writable`: without write access everything looks fine at first
  (reading works), but nothing can be saved. Better to stop and say why.
- `copy_before_update` / `remember_version`: the first start of another
  version copies the database before the migrations run.
"""

import logging
import os
import shutil
import sqlite3
from collections.abc import Iterable
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app.models import Base
from app.services import db_backup

logger = logging.getLogger(__name__)

UPDATE_COPY_PREFIX = "scio-before-"
UPDATE_COPIES_KEEP = 3
# Left free on the disk, so the copy itself cannot stop Scio from saving
FREE_SPACE_RESERVE = 200 * 1024 * 1024

# Rows in the settings table
VERSION_KEY = "app_version"
# The language of devices that have not chosen one, see remember_language
LANGUAGE_KEY = "default_language"
# The version whose copy exists but whose first start has not finished yet
COPIED_FOR_KEY = "update_copy_for"

# The mount points of the Docker image
CONTAINER_DIRS = ("/app/data", "/app/uploads", "/app/claude")


class StartupError(RuntimeError):
    """Scio must not start; the message says what to do."""


# ---------- folders ----------


def _not_writable(paths: Iterable[str | Path]) -> str | None:
    """The first path that exists but cannot be written.

    No test file: this must not depend on free disk space. Only paths Scio
    writes to itself are asked for, because a disk or NAS can have folders of
    its own there (lost+found).
    """
    for path in paths:
        mode = os.R_OK | os.W_OK | (os.X_OK if os.path.isdir(path) else 0)
        if os.path.exists(path) and not os.access(path, mode):
            return str(path)
    return None


def _children(folder: Path) -> list[Path]:
    try:
        return list(folder.iterdir())
    except OSError:  # missing, or not readable: reported for the folder itself
        return []


def _how_to_fix() -> str:
    if not all(os.path.isdir(path) for path in CONTAINER_DIRS):
        return "Give this user write access to it."
    return (
        "Stop Scio and give the folders to this user:\n"
        "  docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_READ_SEARCH"
        f" --entrypoint chown scio -Rh {os.getuid()}:{os.getgid()} {' '.join(CONTAINER_DIRS)}"
    )


def check_writable(database_path: str, uploads_path: str, claude_home: str = "") -> None:
    """Stop if the database or uploads cannot be written.

    The folder of the Claude CLI only gets a warning: everything else works
    without it.
    """
    data_dir = Path(database_path).resolve().parent
    images = Path(uploads_path, "lectures")
    problem = _not_writable(
        [
            data_dir,
            *(f"{database_path}{suffix}" for suffix in ("", "-wal", "-shm")),
            db_backup.get_local_backup_dir(database_path),
            uploads_path,
            images,
            *_children(images),
        ]
    )
    if problem is not None:
        raise StartupError(
            f"Scio cannot write to {problem} (it runs as user {os.getuid()}). {_how_to_fix()}"
        )
    claude = [Path(claude_home, name) for name in ("", ".claude", ".claude.json", ".local")]
    if claude_home and (problem := _not_writable(claude)):
        logger.warning(
            "Scio cannot write to %s, so the Claude subscription may not work. %s",
            problem,
            _how_to_fix(),
        )


# ---------- copy before an update ----------


def _read_setting(conn: sqlite3.Connection, key: str) -> str | None:
    try:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    except sqlite3.OperationalError:  # databases from before the settings table
        return None
    return row[0] if row else None


def _write_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def _connect(database_path: str) -> sqlite3.Connection:
    return sqlite3.connect(database_path, timeout=5)


def _schema_changes(conn: sqlite3.Connection) -> bool:
    """Whether this version adds tables or columns to the database."""
    for table in Base.metadata.sorted_tables:
        columns = {row[1] for row in conn.execute(f'PRAGMA table_info("{table.name}")')}
        if not {column.name for column in table.columns} <= columns:
            return True
    return False


def _make_copy(database_path: str, version: str) -> Path:
    backup_dir = db_backup.get_local_backup_dir(database_path)
    backup_dir.mkdir(parents=True, exist_ok=True)
    size = sum(
        os.path.getsize(path)
        for path in (database_path, f"{database_path}-wal")
        if os.path.exists(path)
    )
    free = shutil.disk_usage(backup_dir).free
    if free < size + FREE_SPACE_RESERVE:
        needed = (size + FREE_SPACE_RESERVE) // 1024**2
        raise OSError(f"{needed} MB of free disk space needed, {free // 1024**2} MB left")
    stamp = f"{datetime.now(timezone.utc):%Y%m%d-%H%M%S}"
    target = backup_dir / f"{UPDATE_COPY_PREFIX}{version}-{stamp}.db"
    db_backup.write_copy(database_path, target)
    return target


def _prune_copies(database_path: str) -> None:
    copies = sorted(
        db_backup.get_local_backup_dir(database_path).glob(f"{UPDATE_COPY_PREFIX}*.db"),
        key=lambda path: (path.stat().st_mtime, path.name),
        reverse=True,
    )
    for path in copies[UPDATE_COPIES_KEEP:]:
        path.unlink()


def copy_before_update(database_path: str, version: str) -> Path | None:
    """Copy the database if `version` starts on it for the first time.

    A failed copy (disk full, damaged file) stops the start only if this
    version changes the database; otherwise there is nothing to go back
    from, and Scio starts with a warning. Returns the copy, if one was made.
    """
    if not os.path.exists(database_path):
        return None
    try:
        with closing(_connect(database_path)) as conn:
            if not conn.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone():
                return None
            if _read_setting(conn, VERSION_KEY) == version:
                return None
            # A start that failed after the copy is tried again and again by
            # Docker: the copy from before the first try is the one to keep.
            if _read_setting(conn, COPIED_FOR_KEY) == version:
                logger.info("The database was already copied for version %s", version)
                return None
            changes = _schema_changes(conn)
    except sqlite3.Error as error:
        raise StartupError(f"Scio cannot read its database {database_path}: {error}") from error

    try:
        copy = _make_copy(database_path, version)
    except Exception as error:
        if changes:
            raise StartupError(
                f"Version {version} changes the database, but the copy made before that failed: "
                f"{error}. Nothing was changed. Solve this and start again, or go back to the "
                "previous version."
            ) from error
        logger.warning(
            "The copy of the database before version %s failed: %s. "
            "This version does not change the database, so Scio starts anyway.",
            version,
            error,
        )
        return None

    logger.info("Copied the database before version %s: %s", version, copy.name)
    try:
        with closing(_connect(database_path)) as conn, conn:
            _write_setting(conn, COPIED_FOR_KEY, version)
        _prune_copies(database_path)
    except (OSError, sqlite3.Error):
        # Only means one more copy, or an old one that stays
        logger.warning("Could not tidy up after copying the database", exc_info=True)
    return copy


def remember_version(database_path: str, version: str) -> None:
    """The migrations of `version` are through: its next start needs no copy."""
    try:
        with closing(_connect(database_path)) as conn, conn:
            if _read_setting(conn, VERSION_KEY) != version:
                _write_setting(conn, VERSION_KEY, version)
            conn.execute("DELETE FROM settings WHERE key = ?", (COPIED_FOR_KEY,))
    except sqlite3.Error:
        # Only means one more copy at the next start
        logger.warning("Could not store the version of the database", exc_info=True)


def is_new_installation(database_path: str) -> bool:
    """Asked before the tables are created."""
    if not os.path.exists(database_path):
        return True
    with closing(_connect(database_path)) as conn:
        return conn.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone() is None


def remember_language(database_path: str, new_installation: bool) -> None:
    """Decided once: an installation from before 0.23.0 becomes German on every
    device, on a new one the browser decides. Each device can choose its own."""
    try:
        with closing(_connect(database_path)) as conn, conn:
            if _read_setting(conn, LANGUAGE_KEY) is None:
                _write_setting(conn, LANGUAGE_KEY, "" if new_installation else "de")
    except sqlite3.Error:
        logger.warning("Could not store the default language", exc_info=True)
