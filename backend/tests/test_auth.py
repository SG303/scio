"""Signing in: the test list "Tests for login and keys" of the app standard,
as far as there are no keys yet. `required` switches on what a later version does."""

import asyncio
import sqlite3
from contextlib import closing
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import auth_middleware, database, main
from app.config import get_settings
from app.models import Base, utc_now
from app.services import auth, passwords
from app.services.passwords import Attempts, hash_password, verify_password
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
    monkeypatch.setattr(auth, "SIGN_IN_REQUIRED", False)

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


@pytest.fixture
def required(monkeypatch):
    monkeypatch.setattr(auth, "SIGN_IN_REQUIRED", True)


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


# ---------- optional ----------


def test_without_an_account_everything_works_as_before(scio):
    browser = scio()
    assert browser.get("/api/auth/session").json() == {
        "state": "setup",
        "required": False,
        "username": None,
        "other_sessions": 0,
    }
    assert browser.post("/api/subjects", json={"title": "Astronomy"}).status_code == 200
    # With an account and without signing in, too
    set_up(scio)
    assert scio().get("/api/subjects").json()[0]["title"] == "Astronomy"


# ---------- 1. closed without a session ----------


def test_every_route_is_closed_except_the_open_list(scio, required):
    set_up(scio)
    stranger = scio(**{"x-scio-client": "1"})
    routes = {
        (method.upper(), path)
        for path, methods in main.app.openapi()["paths"].items()
        for method in methods
    }
    assert len(routes) > 100
    open_routes = set()
    for method, path in routes:
        answer = stranger.request(method, path.replace("{", "").replace("}", ""))
        if answer.status_code == 401 and answer.json()["code"] == "not_signed_in":
            continue
        open_routes.add((method, path))
    # Setup and login are open, but refuse an empty request
    assert open_routes == auth_middleware.OPEN_ROUTES


def test_refused_before_the_body_is_read(scio, required):
    """An upload of 300 MB must not be received first."""
    read = []

    async def receive():
        read.append(1)
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        sent.append(message)

    sent = []
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/documents/upload",
        "headers": [(b"host", b"scio.test"), (b"origin", b"http://scio.test")],
    }
    asyncio.run(auth_middleware.AuthMiddleware(main.app)(scope, receive, send))
    assert sent[0]["status"] == 401
    assert read == []


def test_an_old_version_in_the_browser_keeps_its_ratings(scio, required):
    """Up to 0.20 a 401 deletes a rating for good, a 503 keeps it."""
    assert scio().post("/api/flashcards/cards/1/review", json={}).status_code == 503
    new = scio(**{"x-scio-client": "0.21.0"})
    assert new.post("/api/flashcards/cards/1/review", json={}).status_code == 401


# ---------- 2. setup ----------


def test_setup_needs_the_code_and_works_once(scio, caplog):
    code = code_of(scio)
    file = scio.path.parent / "setup-code"
    assert file.stat().st_mode & 0o777 == 0o600
    assert code not in caplog.text

    wrong = scio().post("/api/auth/setup", json={"code": "ABCD-2345", **ACCOUNT})
    assert (wrong.status_code, wrong.json()["code"]) == (400, "invalid_code")
    browser = set_up(scio)
    assert state(browser) == "signed_in"
    assert not file.exists()

    again = scio().post("/api/auth/setup", json={"code": code, **ACCOUNT})
    assert (again.status_code, again.json()["code"]) == (409, "account_exists")
    # Also after a restart
    with TestClient(main.app):
        assert not file.exists()


@pytest.mark.parametrize(
    ("change", "error"),
    [
        ({"username": "a"}, "invalid_username"),
        ({"username": "with space"}, "invalid_username"),
        ({"password": "too short"}, "invalid_password"),
        ({"password": "x" * 201}, "invalid_password"),
    ],
)
def test_setup_refuses_bad_names_and_passwords(scio, change, error):
    answer = scio().post("/api/auth/setup", json={"code": code_of(scio), **ACCOUNT, **change})
    assert (answer.status_code, answer.json()["code"]) == (400, error)


async def test_only_one_of_two_simultaneous_setups_wins(scio):
    code = code_of(scio)

    async def attempt(name):
        async with scio.sessions() as db:
            return await auth.set_up(db, name, code=code, username=name, password=PASSWORD)

    results = await asyncio.gather(attempt("one"), attempt("two"), return_exceptions=True)

    assert sorted(type(result).__name__ for result in results) == ["AuthError", "str"]
    assert sql(scio, "SELECT count(*) FROM users") == [(1,)]
    assert sql(scio, "SELECT count(*) FROM auth_sessions") == [(1,)]


# ---------- 3. guessing ----------


def test_five_wrong_attempts_lock_the_name_and_the_address(scio):
    set_up(scio)
    for _ in range(5):
        assert sign_in(scio, "wrong")[1].json()["code"] == "invalid_credentials"
    locked = sign_in(scio)[1]
    assert (locked.status_code, locked.json()["code"]) == (429, "too_many_attempts")


async def test_parallel_attempts_do_not_slip_past_the_limit(scio, monkeypatch):
    set_up(scio)
    checked = 0
    verify = passwords.verify_password

    async def counting(password, stored):
        nonlocal checked
        checked += 1
        return await verify(password, stored)

    monkeypatch.setattr(auth, "verify_password", counting)

    async def attempt(i):
        async with scio.sessions() as db:
            await auth.sign_in(db, f"address-{i}", username="demo", password="wrong")

    results = await asyncio.gather(*(attempt(i) for i in range(20)), return_exceptions=True)

    assert checked == 5
    assert sorted(result.code for result in results) == (
        ["invalid_credentials"] * 5 + ["too_many_attempts"] * 15
    )


def test_attempts_end_after_a_minute_and_forget_old_failures():
    attempts = Attempts()
    assert [attempts.take(["a"], now=t) for t in range(5)] == [0] * 5
    assert attempts.take(["a", "b"], now=5) == 60
    assert attempts.take(["b"], now=5) == 0
    assert attempts.take(["a"], now=65) == 0
    # Four failures, then a long pause: they do not add up
    old = Attempts()
    assert [old.take(["a"], now=t) for t in range(4)] == [0] * 4
    assert [old.take(["a"], now=10_000 + t) for t in range(5)] == [0] * 5


async def test_the_password_hash_has_the_shared_format():
    stored = await hash_password(PASSWORD)
    assert stored.startswith("scrypt$16384$8$1$")
    assert await verify_password(PASSWORD, stored)
    assert not await verify_password("other", stored)


# ---------- 4. origin ----------


def test_other_sites_cannot_use_the_session(scio):
    browser = set_up(scio)
    for origin in ("http://evil.test", "null", "http://scio.test.evil.test", "http://scio.test:81"):
        answer = browser.post("/api/auth/logout", headers={"origin": origin})
        assert answer.status_code == 403, origin
    assert state(browser) == "signed_in"


# ---------- 5. other sessions ----------


def test_changing_the_password_signs_out_the_others(scio):
    here = set_up(scio)
    there, _ = sign_in(scio)
    assert here.get("/api/auth/session").json()["other_sessions"] == 1

    wrong = here.post("/api/auth/password", json={"current": "nope", "password": "new password"})
    assert wrong.json()["code"] == "wrong_password"
    changed = here.post(
        "/api/auth/password", json={"current": PASSWORD, "password": "new password"}
    )
    assert changed.json()["other_sessions"] == 0
    assert (state(here), state(there)) == ("signed_in", "signed_out")
    assert sign_in(scio)[1].status_code == 400
    assert sign_in(scio, "new password")[1].status_code == 200


def test_resetting_the_password_signs_out_everyone(scio, monkeypatch, capsys):
    browser = set_up(scio)

    def reset(*typed):
        answers = iter(typed)
        monkeypatch.setattr(reset_password, "getpass", lambda _: next(answers))
        asyncio.run(reset_password.main())

    with pytest.raises(SystemExit, match="not the same"):
        reset("new password", "new passwort")
    with pytest.raises(SystemExit, match="at least 10"):
        reset("short", "short")
    assert state(browser) == "signed_in"

    reset("new password", "new password")
    assert "new password" not in capsys.readouterr().out
    assert state(browser) == "signed_out"
    assert sign_in(scio)[1].status_code == 400
    assert sign_in(scio, "new password")[1].status_code == 200


def test_resetting_the_password_needs_an_account(scio):
    with pytest.raises(SystemExit, match="no account yet"):
        asyncio.run(reset_password.main())


async def test_a_password_changed_during_the_check_wins(scio, monkeypatch):
    """No session for the old password, even if its check had already begun."""
    set_up(scio)
    verify = passwords.verify_password

    async def slow(password, stored):
        result = await verify(password, stored)
        sql(scio, "UPDATE users SET password_hash = 'scrypt$1$1$1$AA==$AA=='")
        return result

    monkeypatch.setattr(auth, "verify_password", slow)
    async with scio.sessions() as db:
        with pytest.raises(auth.AuthError, match="wrong"):
            await auth.sign_in(db, "client", username="demo", password=PASSWORD)
    assert sql(scio, "SELECT count(*) FROM auth_sessions") == [(1,)]  # from the setup


def test_signing_out_ends_the_session_on_the_server(scio):
    browser = set_up(scio)
    token = browser.cookies["scio_session"]
    assert browser.post("/api/auth/logout").status_code == 204
    assert "scio_session" not in browser.cookies
    copy = scio(cookie=f"scio_session={token}")
    assert state(copy) == "signed_out"
    assert copy.post("/api/auth/logout").status_code == 401


def test_sign_out_the_other_devices(scio):
    here = set_up(scio)
    there, _ = sign_in(scio)
    assert here.delete("/api/auth/sessions/others").json()["other_sessions"] == 0
    assert (state(here), state(there)) == ("signed_in", "signed_out")


# ---------- 7. HTTP and HTTPS, cookie and expiry ----------


@pytest.mark.parametrize(("scheme", "secure"), [("http", False), ("https", True)])
def test_works_directly_and_behind_a_proxy_that_ends_https(scio, scheme, secure):
    """The proxy passes the host on; only Origin still knows about HTTPS."""
    browser = scio(origin=f"{scheme}://scio.test")
    answer = browser.post("/api/auth/setup", json={"code": code_of(scio), **ACCOUNT})
    cookie = answer.headers["set-cookie"]
    assert ("Secure" in cookie) is secure
    assert "HttpOnly" in cookie and "SameSite=Lax" in cookie
    token = cookie.split("scio_session=")[1].split(";")[0]
    saved = browser.post(
        "/api/subjects", json={"title": "x"}, headers={"cookie": f"scio_session={token}"}
    )
    assert saved.status_code == 200


def test_only_the_hash_of_the_token_is_stored(scio):
    token = set_up(scio).cookies["scio_session"]
    assert token not in "\n".join(str(row) for row in sql(scio, "SELECT * FROM auth_sessions"))


async def test_a_session_lasts_90_days_from_its_last_use(scio):
    token = set_up(scio).cookies["scio_session"]
    now = utc_now()

    async def use(days):
        async with scio.sessions() as db:
            found = await auth.resolve(db, token, now + timedelta(days=days))
            return found and found[1]

    assert await use(0.5) is False  # not written again on the first day
    assert await use(80) is True
    assert await use(80.5) is False
    assert await use(169) is True
    assert await use(169 + 91) is None


def test_the_cookie_is_renewed_with_the_session(scio):
    browser = set_up(scio)
    assert "set-cookie" not in browser.get("/api/subjects").headers
    sql(scio, "UPDATE auth_sessions SET expires_at = datetime('now', '+10 days')")
    renewed = browser.get("/api/subjects", headers={"origin": "", "referer": f"{HOST}/subjects"})
    assert "scio_session=" in renewed.headers["set-cookie"]


def test_answers_cannot_be_framed(scio):
    headers = scio().get("/").headers
    assert headers["x-frame-options"] == "DENY"
    assert headers["x-content-type-options"] == "nosniff"
