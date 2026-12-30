"""Automatic SQLite database backups (online-consistent copies).

Backups live in a "backups" folder next to the configured database file
(the Docker bind mount data/) or in BACKUP_DIR, named
scio-backup-YYYYMMDD-HHMMSS.db. A BACKUP_DIR that is missing, full or not
writable never affects the rest of Scio: nothing touches it at startup, and
a failed backup is logged and tried again a day later.
Creation uses stdlib sqlite3's Connection.backup(), which yields a
consistent snapshot even while other connections write, and runs in a
worker thread so the event loop is never blocked. Every backup is
verified with PRAGMA integrity_check before it counts as successful.
"""

import asyncio
import logging
import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app.config import get_settings

logger = logging.getLogger(__name__)

# Scheduling: first backup ~1 minute after startup, then once a day.
BACKUP_INTERVAL_SECONDS = 24 * 3600
FIRST_BACKUP_DELAY_SECONDS = 60
# How many most-recent backup files to keep.
RETENTION_KEEP = 14

BACKUP_DIR_NAME = "backups"
BACKUP_FILE_PREFIX = "scio-backup-"
BACKUP_FILE_SUFFIX = ".db"
PARTIAL_SUFFIX = ".partial"


# Why the last backup failed, None after one that worked. The next start tries
# again after a minute, so this does not have to survive a restart.
last_failure: dict | None = None

# One backup at a time, so none removes the unfinished file of another
_backup_lock = asyncio.Lock()


def get_local_backup_dir(database_path: str) -> Path:
    """ "<db parent>/backups": always holds the copies made before an update
    (services/startup.py), which must not depend on another device."""
    return Path(database_path).resolve().parent / BACKUP_DIR_NAME


def get_backup_dir(database_path: str) -> Path:
    """Directory holding the daily backups: BACKUP_DIR or the local one."""
    configured = get_settings().backup_dir.strip()
    return Path(configured) if configured else get_local_backup_dir(database_path)


def _unique_target_path(backup_dir: Path, now: datetime) -> Path:
    """Backup path for the current second; adds a counter suffix on
    collision (two backups within the same second)."""
    target = backup_dir / (f"{BACKUP_FILE_PREFIX}{now:%Y%m%d-%H%M%S}{BACKUP_FILE_SUFFIX}")
    counter = 1
    while target.exists():
        target = backup_dir / (
            f"{BACKUP_FILE_PREFIX}{now:%Y%m%d-%H%M%S}-{counter}{BACKUP_FILE_SUFFIX}"
        )
        counter += 1
    return target


def _backup_files(backup_dir: Path) -> list[Path]:
    """All backup files (scio-backup-*.db) in the directory, newest first.

    Only files with the exact backup prefix and suffix are ever returned
    or scanned; anything else in the directory is left alone.
    """
    if not backup_dir.is_dir():
        return []
    files = [
        path
        for path in backup_dir.iterdir()
        if path.is_file()
        and path.name.startswith(BACKUP_FILE_PREFIX)
        and path.name.endswith(BACKUP_FILE_SUFFIX)
    ]
    # Newest first by mtime; name as tie-breaker for same-second files.
    files.sort(key=lambda path: (path.stat().st_mtime, path.name), reverse=True)
    return files


def _create_backup_sync(database_path: str) -> Path:
    """Blocking part of a backup: copy + integrity check. Returns the
    backup file path or raises."""
    source_path = Path(database_path)
    if not source_path.is_file():
        raise FileNotFoundError(f"Database file not found: {database_path}")

    backup_dir = get_backup_dir(database_path)
    _check_backup_dir(backup_dir)
    remove_partial_copies(backup_dir)
    target_path = _unique_target_path(backup_dir, datetime.now(timezone.utc))
    write_copy(database_path, target_path)
    return target_path


def _check_backup_dir(backup_dir: Path) -> None:
    """Create the folder if needed; raise with a message that says what to do."""
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise RuntimeError(
            f"The backup folder {backup_dir} does not exist and cannot be created "
            f"({error.strerror}). In Docker, mount a folder there."
        ) from error
    if not os.access(backup_dir, os.R_OK | os.W_OK | os.X_OK):
        raise RuntimeError(
            f"Scio cannot write to the backup folder {backup_dir} (it runs as user "
            f"{os.getuid()}). Give this user write access to it."
        )


def write_copy(database_path: str, target_path: Path) -> None:
    """Write a checked copy of the database to `target_path`, or raise.

    The file only gets its name once it is complete, so a copy that failed
    (e.g. disk full) is never taken for a backup and leaves nothing behind.
    """
    partial = target_path.with_name(f"{target_path.name}{PARTIAL_SUFFIX}")
    # Connect to an existing DB: the main DB is written live by the app,
    # so a plain file copy would risk a torn snapshot. Connection.backup()
    # produces an online-consistent copy instead (WAL handled internally).
    try:
        with (
            closing(sqlite3.connect(database_path)) as source,
            closing(sqlite3.connect(partial)) as target,
        ):
            # No shared memory, which network drives do not support, and no
            # journal beside the file: a copy that fails is thrown away anyway
            target.execute("PRAGMA locking_mode=EXCLUSIVE")
            target.execute("PRAGMA journal_mode=OFF")
            source.backup(target)
            check = target.execute("PRAGMA integrity_check").fetchone()[0]
            if check != "ok":
                raise RuntimeError(f"Backup integrity check failed: {check}")
        partial.replace(target_path)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise


def remove_partial_copies(backup_dir: Path) -> None:
    """While no copy is running: remove what a killed one left."""
    for leftover in backup_dir.glob(f"scio-*{PARTIAL_SUFFIX}*"):
        leftover.unlink(missing_ok=True)


async def create_backup(database_path: str) -> dict:
    """Create one verified backup and apply retention afterwards.

    The blocking work runs in a worker thread. Returns a dict
    shaped like schemas.settings.BackupInfo: file_name, size_bytes and
    created_at (ISO timestamp of the backup file, UTC offset included).
    """
    global last_failure
    async with _backup_lock:
        try:
            info = await asyncio.to_thread(_backup_and_prune, database_path)
        except Exception as error:
            last_failure = {
                "failed_at": datetime.now(timezone.utc).isoformat(),
                "reason": str(error),
            }
            raise
        last_failure = None
        return info


def _backup_and_prune(database_path: str) -> dict:
    target_path = _create_backup_sync(database_path)

    # Retention is best-effort: a failed prune must not void the fresh
    # backup, so it never propagates as an error.
    try:
        prune_old_backups(get_backup_dir(database_path))
    except Exception:
        logger.error("Backup retention cleanup failed", exc_info=True)

    stat = target_path.stat()
    return {
        "file_name": target_path.name,
        "size_bytes": stat.st_size,
        "created_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
    }


def list_backups(database_path: str) -> list[dict]:
    """All backups of the database, newest first (empty list if the
    backup directory does not exist yet)."""
    backups = []
    for path in _backup_files(get_backup_dir(database_path)):
        stat = path.stat()
        backups.append(
            {
                "file_name": path.name,
                "size_bytes": stat.st_size,
                "created_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
            }
        )
    return backups


def prune_old_backups(backup_dir: Path) -> list[str]:
    """Keep the RETENTION_KEEP newest backup files, delete the rest.
    Returns the file names that were deleted; only scio-backup-*.db
    files are ever touched."""
    files = _backup_files(backup_dir)
    deleted = []
    for path in files[RETENTION_KEEP:]:
        path.unlink()
        deleted.append(path.name)
    return deleted


async def run_backup_cycle(database_path: str) -> dict | None:
    """One scheduled backup cycle: create a verified backup, then prune.
    Callable directly (tests) independent of the 24h loop in main.py.
    Returns the backup info dict, or None when the backup failed
    (the error is logged and the loop keeps running)."""
    try:
        info = await create_backup(database_path)
    except Exception as error:
        # The reason first: a traceback alone is hard to read
        logger.error("Automatic database backup failed: %s", error, exc_info=True)
        return None
    logger.info(
        "Database backup created: %s (%d bytes)",
        info["file_name"],
        info["size_bytes"],
    )
    return info
