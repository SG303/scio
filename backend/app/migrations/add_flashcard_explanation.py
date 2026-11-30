"""Add the stored AI explanation (ai_explanation, ai_explanation_material) to
flashcards. Fresh databases get the columns from create_all(); this upgrades
existing ones. Idempotent (PRAGMA check); existing cards start without an
explanation."""

import logging
import os
import sqlite3

from app.config import get_settings

logger = logging.getLogger(__name__)

COLUMNS = {
    "ai_explanation": "TEXT",
    "ai_explanation_material": "VARCHAR(20)",
}


def migrate(db_path: str | None = None) -> None:
    db_path = db_path or get_settings().database_path
    if not os.path.exists(db_path):
        return
    conn = sqlite3.connect(db_path)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='flashcards'")
        if cursor.fetchone() is None:
            return
        cursor.execute("PRAGMA table_info(flashcards)")
        existing = {row[1] for row in cursor.fetchall()}
        for name, sql_type in COLUMNS.items():
            if name not in existing:
                cursor.execute(f"ALTER TABLE flashcards ADD COLUMN {name} {sql_type}")
                logger.info("Added '%s' column to flashcards", name)
        conn.commit()
    finally:
        conn.close()
