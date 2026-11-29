"""Add deck_ids (the selected decks of a mixed study session) to
study_sessions. Fresh databases get the column from create_all(); this
upgrades existing ones. Idempotent (PRAGMA check). Existing sessions keep
NULL (single-deck sessions)."""

import logging
import os
import sqlite3

from app.config import get_settings

logger = logging.getLogger(__name__)


def migrate(db_path: str | None = None) -> None:
    db_path = db_path or get_settings().database_path
    if not os.path.exists(db_path):
        return
    conn = sqlite3.connect(db_path)
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='study_sessions'"
        )
        if cursor.fetchone() is None:
            return
        cursor.execute("PRAGMA table_info(study_sessions)")
        if "deck_ids" not in {row[1] for row in cursor.fetchall()}:
            cursor.execute("ALTER TABLE study_sessions ADD COLUMN deck_ids JSON")
            logger.info("Added 'deck_ids' column to study_sessions")
        conn.commit()
    finally:
        conn.close()
