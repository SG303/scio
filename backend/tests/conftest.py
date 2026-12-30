"""Shared fixtures and helpers for the Scio backend test suite."""

import os
import sys
import tempfile
from datetime import timezone
from pathlib import Path

import pytest

# Make `app` importable regardless of where pytest is invoked from
BACKEND_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_ROOT))

# The app opens its own database when a test calls it over HTTP: never the one
# of a developer in backend/data
_directory = tempfile.TemporaryDirectory(prefix="scio-tests-")
os.environ["DATABASE_PATH"] = f"{_directory.name}/scio.db"

from auth_helpers import required, scio  # noqa: E402, F401 (fixtures)

from app.services import study_day  # noqa: E402


@pytest.fixture(autouse=True)
def study_days_in_utc(monkeypatch):
    """Study days in UTC unless a test sets another zone (the host's TZ must
    not change results)."""
    monkeypatch.setattr(study_day, "study_timezone", lambda: timezone.utc)


class MockDocument:
    """Lightweight stand-in for app.models.Document (no DB required)."""

    def __init__(self, title: str, doc_type: str, content: str):
        self.title = title
        self.doc_type = doc_type
        self.content = content
