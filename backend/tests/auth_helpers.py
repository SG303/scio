"""Scio with its own empty database, and browsers and programs that use it."""

import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import database, main
from app.config import get_settings
from app.models import Base
from app.services import auth, claude_cli
from app.services.passwords import Attempts
from app.tools import reset_password

HOST = "http://scio.test"
PASSWORD = "correct horse"
ACCOUNT = {"username": "Demo", "password": PASSWORD}


@pytest.fixture
def scio(tmp_path, monkeypatch):
    """Scio started on an empty database; returns a function that opens a browser."""
    path = tmp_path / "scio.db"
    # No pool: every browser below runs in its own event loop
    engine = create_async_engine(
        f"sqlite+aiosqlite:///{path}", connect_args={"timeout": 5}, poolclass=NullPool
    )
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "settings", get_settings())
    monkeypatch.setattr(main.settings, "database_path", str(path))
    for module in (main, database, reset_password):
        monkeypatch.setattr(module, "async_session", sessions)
    monkeypatch.setattr(auth, "attempts", Attempts())
    # Tests call every address: they must never reach the Claude CLI of the host
    monkeypatch.setattr(claude_cli, "cli_path", lambda: None)
    monkeypatch.setattr(claude_cli, "can_install", lambda: False)

    async def init_db():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    monkeypatch.setattr(main, "init_db", init_db)

    with TestClient(main.app):  # starts once; the browsers below only connect

        def browser(origin=HOST, **headers):
            return TestClient(main.app, base_url=HOST, headers={"origin": origin, **headers})

        browser.path = path
        browser.sessions = sessions
        yield browser


def code_of(scio):
    return (scio.path.parent / "setup-code").read_text().strip()


def set_up(scio):
    browser = scio()
    answer = browser.post("/api/auth/setup", json={"code": code_of(scio), **ACCOUNT})
    assert answer.status_code == 201, answer.text
    return browser


def sign_in(scio, password=PASSWORD, name="demo", browser=None):
    browser = browser or scio()
    answer = browser.post("/api/auth/login", json={"username": name, "password": password})
    return browser, answer


def state(browser):
    return browser.get("/api/auth/session").json()["state"]


def sql(scio, statement):
    with closing(sqlite3.connect(scio.path)) as conn, conn:
        return conn.execute(statement).fetchall()
