"""Tests for the checks at startup: writable folders, the copy of the database
before another version starts on it, the health check."""

import os
import shutil
import sqlite3
from contextlib import closing

import pytest
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import main
from app.config import get_settings
from app.migrations import add_flashcard_tables, add_subjects_table, add_template_fields
from app.models import Base
from app.services import db_backup, startup


@pytest.fixture
def database(tmp_path):
    """A complete database without a stored version, like one of 0.18.0."""
    path = tmp_path / "data" / "scio.db"
    path.parent.mkdir()
    engine = create_engine(f"sqlite:///{path}")
    Base.metadata.create_all(engine)
    engine.dispose()
    execute(path, "INSERT INTO subjects (title) VALUES ('Astronomy')")
    return str(path)


def execute(path, sql):
    with closing(sqlite3.connect(path)) as conn, conn:
        return conn.execute(sql).fetchall()


def copies(database):
    return sorted(p.name for p in db_backup.get_local_backup_dir(database).glob("*"))


def disk_with(monkeypatch, free):
    usage = shutil.disk_usage("/")._replace(free=free)
    monkeypatch.setattr(startup.shutil, "disk_usage", lambda _: usage)


# ---------- copy before an update ----------


def test_first_start_of_a_version_copies_the_database_once(database):
    copy = startup.copy_before_update(database, "1.1.0")

    assert copy.name.startswith("scio-before-1.1.0-")
    assert execute(copy, "SELECT title FROM subjects") == [("Astronomy",)]
    startup.remember_version(database, "1.1.0")

    assert startup.copy_before_update(database, "1.1.0") is None
    assert copies(database) == [copy.name]
    # Not one of the daily backups, so those never push it out
    assert db_backup.list_backups(database) == []


def test_new_installation_needs_no_copy(tmp_path):
    assert startup.copy_before_update(str(tmp_path / "scio.db"), "1.1.0") is None
    empty = tmp_path / "empty.db"
    empty.touch()
    assert startup.copy_before_update(str(empty), "1.1.0") is None
    assert not (tmp_path / "backups").exists()


def test_a_start_that_keeps_failing_makes_only_one_copy(database):
    copy = startup.copy_before_update(database, "1.1.0")
    execute(database, "DELETE FROM subjects")  # a migration that went wrong

    for _ in range(5):
        assert startup.copy_before_update(database, "1.1.0") is None

    assert copies(database) == [copy.name]
    assert execute(copy, "SELECT title FROM subjects") == [("Astronomy",)]


def test_a_later_attempt_after_going_back_copies_again(database):
    startup.remember_version(database, "1.0.0")
    assert startup.copy_before_update(database, "1.1.0")  # never finished
    # The old version runs for a while
    assert startup.copy_before_update(database, "1.0.0") is None
    startup.remember_version(database, "1.0.0")

    assert startup.copy_before_update(database, "1.1.0")


def test_only_the_newest_copies_are_kept(database):
    names = []
    for minor in range(5):
        names.append(startup.copy_before_update(database, f"1.{minor}.0").name)
        os.utime(db_backup.get_local_backup_dir(database) / names[-1], (minor, minor))
        startup.remember_version(database, f"1.{minor}.0")

    assert copies(database) == names[-startup.UPDATE_COPIES_KEEP :]


def test_full_disk_does_not_stop_a_version_without_database_changes(database, monkeypatch, caplog):
    disk_with(monkeypatch, free=50 * 1024**2)

    assert startup.copy_before_update(database, "1.1.0") is None

    assert "starts anyway" in caplog.text
    assert copies(database) == []


def test_full_disk_stops_a_version_that_changes_the_database(database, monkeypatch):
    execute(database, "ALTER TABLE lectures DROP COLUMN formatted_at")
    disk_with(monkeypatch, free=50 * 1024**2)

    with pytest.raises(startup.StartupError, match="MB of free disk space needed, 50 MB left"):
        startup.copy_before_update(database, "1.1.0")

    disk_with(monkeypatch, free=10 * 1024**3)
    assert startup.copy_before_update(database, "1.1.0")


def test_a_copy_that_fails_halfway_leaves_nothing_behind(database, monkeypatch):
    def broken_replace(self, target):
        raise OSError("No space left on device")

    monkeypatch.setattr(db_backup.Path, "replace", broken_replace)

    assert startup.copy_before_update(database, "1.1.0") is None
    assert copies(database) == []


def test_leftovers_of_a_killed_copy_are_removed(database):
    backup_dir = db_backup.get_local_backup_dir(database)
    backup_dir.mkdir()
    for name in ("scio-backup-1.db", "scio-backup-2.db.partial", "scio-before-3.db.partial-wal"):
        (backup_dir / name).touch()

    db_backup.remove_partial_copies(backup_dir)

    assert copies(database) == ["scio-backup-1.db"]


def test_a_database_from_before_the_settings_table_is_copied(database):
    execute(database, "DROP TABLE settings")

    assert startup.copy_before_update(database, "1.1.0")


def test_a_file_that_is_no_database_stops_with_a_message(tmp_path):
    path = tmp_path / "scio.db"
    path.write_text("not a database" * 100)

    with pytest.raises(startup.StartupError, match="cannot read its database"):
        startup.copy_before_update(str(path), "1.1.0")


# ---------- folders ----------


@pytest.fixture
def folders(database, tmp_path):
    (tmp_path / "uploads" / "lectures" / "1").mkdir(parents=True)
    (tmp_path / "claude" / ".claude").mkdir(parents=True)
    db_backup.get_local_backup_dir(database).mkdir()
    yield tmp_path
    for path in tmp_path.rglob("*"):
        path.chmod(0o700)


def check(folders):
    startup.check_writable(
        str(folders / "data/scio.db"), str(folders / "uploads"), str(folders / "claude")
    )


needs_user = pytest.mark.skipif(os.getuid() == 0, reason="root may write everywhere")


@needs_user
@pytest.mark.parametrize(
    "path", ["data", "data/scio.db", "data/backups", "uploads", "uploads/lectures/1"]
)
def test_data_that_cannot_be_written_stops_the_start(folders, path):
    (folders / path).chmod(0o500)

    with pytest.raises(startup.StartupError, match=f"cannot write to .*{path} "):
        check(folders)


@needs_user
def test_claude_folder_and_foreign_folders_do_not_stop_the_start(folders, caplog):
    (folders / "claude/.claude").chmod(0o500)
    (folders / "data/lost+found").mkdir(mode=0)

    check(folders)

    assert "Claude subscription may not work" in caplog.text


def test_missing_folders_are_no_problem(tmp_path):
    startup.check_writable(str(tmp_path / "data/scio.db"), str(tmp_path / "uploads"), "")


# ---------- whole start, health check, migrations ----------


@pytest.fixture
def app_on(monkeypatch):
    """Point the app at a database, including its engine."""

    def point(database):
        engine = create_async_engine(f"sqlite+aiosqlite:///{database}")
        monkeypatch.setattr(main, "async_session", async_sessionmaker(engine))
        # Another test may have cleared the cache of get_settings meanwhile
        monkeypatch.setattr(main, "settings", get_settings())
        monkeypatch.setattr(main.settings, "database_path", str(database))

        async def init_db():
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)

        monkeypatch.setattr(main, "init_db", init_db)
        return main.app

    return point


def test_start_copies_first_then_migrates_and_remembers_the_version(database, app_on):
    from fastapi.testclient import TestClient

    execute(database, "ALTER TABLE lectures DROP COLUMN formatted_at")

    with TestClient(app_on(database)) as client:
        response = client.get("/api/health")
        assert (response.status_code, response.json()) == (
            200,
            {"status": "ok", "version": main.VERSION},
        )

    [copy] = db_backup.get_local_backup_dir(database).glob("scio-before-*.db")
    before = {row[1] for row in execute(copy, "PRAGMA table_info(lectures)")}
    after = {row[1] for row in execute(database, "PRAGMA table_info(lectures)")}
    assert after - before == {"formatted_at"}
    stored = dict(execute(database, "SELECT key, value FROM settings"))
    assert stored[startup.VERSION_KEY] == main.VERSION
    assert startup.COPIED_FOR_KEY not in stored
    # It was used before there was a choice of language
    assert stored[startup.LANGUAGE_KEY] == "de"


def test_on_a_new_installation_the_browser_decides_the_language(tmp_path, app_on):
    from fastapi.testclient import TestClient

    database = tmp_path / "scio.db"
    for _ in range(2):  # it stays like that at the next start
        with TestClient(app_on(database)) as client:
            assert client.get("/api/health").status_code == 200
        assert (
            dict(execute(database, "SELECT key, value FROM settings"))[startup.LANGUAGE_KEY] == ""
        )


def test_health_is_503_without_a_working_database(tmp_path, app_on):
    from fastapi.testclient import TestClient

    broken = tmp_path / "scio.db"
    broken.write_text("not a database" * 100)

    response = TestClient(app_on(broken)).get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"status": "error", "version": main.VERSION}


@pytest.mark.parametrize(
    "migration", [add_flashcard_tables, add_subjects_table, add_template_fields]
)
def test_old_migrations_use_the_configured_database(database, migration, monkeypatch, capsys):
    monkeypatch.setattr(get_settings(), "database_path", database)

    migration.migrate()

    assert f"Using database: {database}" in capsys.readouterr().out
