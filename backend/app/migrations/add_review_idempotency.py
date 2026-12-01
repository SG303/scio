"""Add flashcard_reviews.client_review_id with its unique index, so a retried
or offline-replayed rating is stored only once. Fresh databases get both from
create_all(); this upgrades existing ones. Idempotent (PRAGMA check and
CREATE UNIQUE INDEX IF NOT EXISTS with the ORM's index name); existing
reviews keep NULL, which the unique index allows any number of times."""

import logging
import os
import sqlite3

from app.config import get_settings

logger = logging.getLogger(__name__)

INDEX_NAME = "ix_flashcard_reviews_client_review_id"


def migrate(db_path: str | None = None) -> None:
    db_path = db_path or get_settings().database_path
    if not os.path.exists(db_path):
        return
    conn = sqlite3.connect(db_path)
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='flashcard_reviews'"
        )
        if cursor.fetchone() is None:
            return
        cursor.execute("PRAGMA table_info(flashcard_reviews)")
        if "client_review_id" not in {row[1] for row in cursor.fetchall()}:
            cursor.execute("ALTER TABLE flashcard_reviews ADD COLUMN client_review_id VARCHAR(64)")
            logger.info("Added 'client_review_id' column to flashcard_reviews")
        cursor.execute(
            f"CREATE UNIQUE INDEX IF NOT EXISTS {INDEX_NAME} "
            "ON flashcard_reviews (client_review_id)"
        )
        conn.commit()
    finally:
        conn.close()
