"""API keys: point 6 of the test list of the app standard, and what the two
programs that use them rely on."""

import logging

import pytest
from auth_helpers import HOST, set_up, sql, state
from fastapi.testclient import TestClient

from app import auth_middleware, main
from app.services import api_keys


@pytest.fixture
def owner(scio):
    return set_up(scio)


def create(owner, name="life-hub"):
    answer = owner.post("/api/auth/keys", json={"name": name})
    assert answer.status_code == 201, answer.text
    return answer.json()


def program(key, **headers):
    """Another program: no Origin, no cookie."""
    return TestClient(
        main.app, base_url=HOST, headers={"authorization": f"Bearer {key}", **headers}
    )


def refusal(answer):
    return answer.status_code, answer.json().get("code")


def test_a_key_is_shown_once_and_only_its_hash_is_stored(scio, owner, caplog):
    caplog.set_level(logging.INFO)
    created = create(owner, "  life-hub ")
    assert created["name"] == "life-hub"
    assert created["key"].startswith("scio_") and len(created["key"]) > 40
    [listed] = owner.get("/api/auth/keys").json()
    assert listed == {k: created[k] for k in ("id", "name", "created_at", "last_used_at")}
    assert created["key"] not in str(sql(scio, "SELECT * FROM api_keys"))
    assert created["key"] not in caplog.text


def test_a_key_reads_what_the_programs_need_and_nothing_else(owner):
    """Every route once, with a valid key: only the list answers."""
    client = program(create(owner)["key"])
    reachable = set()
    for path, methods in main.app.openapi()["paths"].items():
        for method in methods:
            answer = client.request(method, path.replace("{", "").replace("}", ""))
            if refusal_of_key(answer):
                continue
            reachable.add((method.upper(), path))
    keys = {("GET", path) for path in auth_middleware.KEY_ROUTES - {auth_middleware.OPENAPI}}
    # The open routes ask for no key; signing in with one is not possible there
    assert reachable == keys | auth_middleware.OPEN_ROUTES
    assert client.get("/openapi.json").json()["info"]["version"] == main.VERSION


def test_a_key_reads_the_cards_of_a_deck_and_changes_none(owner):
    owner.post("/api/flashcards/decks", json={"title": "Planets"})
    card = {"front": "Which planet is red?", "back": "Mars"}
    assert owner.post("/api/flashcards/decks/1/cards", json=card).status_code == 200
    client = program(create(owner, "Quiz")["key"])

    [read] = client.get("/api/flashcards/decks/1/cards").json()
    assert (read["id"], read["front"], read["back"]) == (1, card["front"], card["back"])
    assert client.get("/api/flashcards/decks/2/cards").status_code == 404
    for method, path, body in (
        ("POST", "/api/flashcards/decks/1/cards", card),
        ("POST", "/api/flashcards/cards/1/review", {"rating": 3}),
        ("POST", "/api/flashcards/cards/1/explanation", {}),
        ("POST", "/api/flashcards/cards/1/explanation/ask", {}),
        ("PUT", "/api/flashcards/cards/1", {"front": "x"}),
        ("DELETE", "/api/flashcards/cards/1", None),
        ("GET", "/api/flashcards/decks/1", None),
    ):
        assert refusal(client.request(method, path, json=body)) == (403, "session_required"), path
    assert owner.get("/api/flashcards/decks/1/cards").json() == [read]


def refusal_of_key(answer):
    return answer.status_code == 403 and answer.json().get("code") == "session_required"


def test_every_listed_route_exists():
    paths = main.app.openapi()["paths"]
    for path in auth_middleware.KEY_ROUTES - {auth_middleware.OPENAPI}:
        assert "get" in paths[path], path


@pytest.mark.parametrize(
    "header", ["Bearer wrong", "bearer wrong", "Bearer", "Bearer ", "BEARER  ", "Bearer a b"]
)
def test_a_wrong_or_empty_key_is_refused_even_next_to_a_valid_cookie(owner, header):
    answer = owner.get("/api/subjects", headers={"authorization": header})
    assert refusal(answer) == (401, "invalid_key")
    assert owner.get("/api/subjects").status_code == 200


def test_another_kind_of_authorization_is_no_key(owner):
    """A proxy with a password of its own passes it on."""
    assert owner.get("/api/subjects", headers={"authorization": "Basic eA=="}).status_code == 200


def test_the_cookie_does_not_count_next_to_a_key(owner):
    key = create(owner)["key"]
    both = {"authorization": f"Bearer {key}"}
    assert refusal(owner.post("/api/subjects", json={"title": "x"}, headers=both)) == (
        403,
        "session_required",
    )
    assert refusal(owner.get("/api/auth/keys", headers=both)) == (403, "session_required")
    assert owner.get("/api/auth/session", headers=both).json()["state"] == "signed_out"


def test_revoking_works_at_once(owner):
    first, second = create(owner), create(owner, "Obsidian")
    client = program(first["key"])
    assert client.get("/api/subjects").status_code == 200
    assert owner.delete(f"/api/auth/keys/{first['id']}").status_code == 204
    assert refusal(client.get("/api/subjects")) == (401, "invalid_key")
    assert program(second["key"]).get("/api/subjects").status_code == 200
    assert refusal(owner.delete(f"/api/auth/keys/{first['id']}")) == (404, "key_not_found")


def test_keys_outlive_a_new_password_and_signing_out(owner):
    client = program(create(owner)["key"])
    owner.post("/api/auth/password", json={"current": "correct horse", "password": "new password"})
    owner.post("/api/auth/logout")
    assert state(owner) == "signed_out"
    assert client.get("/api/subjects").status_code == 200


def test_only_the_owner_manages_keys(scio, owner):
    stranger = scio()
    assert refusal(stranger.get("/api/auth/keys")) == (401, "not_signed_in")
    assert refusal(stranger.post("/api/auth/keys", json={"name": "x"})) == (401, "not_signed_in")
    assert refusal(stranger.delete("/api/auth/keys/1")) == (401, "not_signed_in")


def test_names_and_the_number_of_keys_are_limited(owner, monkeypatch):
    for name in ("", "   ", "x" * 61):
        assert owner.post("/api/auth/keys", json={"name": name}).status_code == 422
    monkeypatch.setattr(api_keys, "MAX_KEYS", 1)
    create(owner)
    assert refusal(owner.post("/api/auth/keys", json={"name": "two"})) == (409, "too_many_keys")
    assert len(owner.get("/api/auth/keys").json()) == 1


def test_last_used_is_noted_at_most_once_a_minute(scio, owner):
    client = program(create(owner)["key"])

    def last_used():
        return owner.get("/api/auth/keys").json()[0]["last_used_at"]

    assert last_used() is None
    client.get("/api/subjects")
    first = last_used()
    assert first.endswith("+00:00")
    client.get("/api/subjects")
    assert last_used() == first
    sql(scio, "UPDATE api_keys SET last_used_at = datetime('now', '-61 seconds')")
    client.get("/api/subjects")
    assert last_used() > first


def test_a_wrong_origin_is_refused_and_none_is_needed_with_a_key(owner):
    key = create(owner)["key"]
    write = {"json": {"title": "x"}}
    foreign = program(key, origin="http://evil.test").post("/api/subjects", **write)
    assert foreign.status_code == 403 and "code" not in foreign.json()
    assert refusal(program(key).post("/api/subjects", **write)) == (403, "session_required")


def test_without_a_key_a_program_is_told_to_send_one(scio):
    client = TestClient(main.app, base_url=HOST)
    for path in ("/api/subjects", "/api/flashcards/streak", "/openapi.json"):
        assert refusal(client.get(path)) == (401, "not_signed_in")


def test_the_answers_keep_what_the_programs_read(owner):
    """life-hub (src/modules/integrations/scio.ts), the Obsidian plugin
    (src/sync.ts) and an assistant that asks questions from the cards. Fields may
    be added, never removed or renamed."""
    owner.post("/api/subjects", json={"title": "Astronomy"})
    owner.post("/api/subjects/1/lectures", json={"title": "Moon"})
    owner.post("/api/flashcards/decks", json={"title": "Planets", "subject_id": 1})
    owner.post("/api/flashcards/decks/1/cards", json={"front": "Red?", "back": "Mars"})
    client = program(create(owner)["key"])

    def fields(path):
        answer = client.get(path).json()
        return set(answer[0] if isinstance(answer, list) else answer)

    assert fields("/api/flashcards/streak") >= {
        "current_streak",
        "daily_goal",
        "due_today",
        "reviews_today",
    }
    assert fields("/api/flashcards/decks") >= {
        "due_reviews",
        "id",
        "new_available",
        "subject_id",
        "title",
    }
    assert fields("/api/flashcards/decks/1/cards") >= {
        "back",
        "deck_id",
        "front",
        "id",
        "next_review_at",
        "state",
    }
    assert fields("/api/subjects") >= {"id", "title"}
    assert fields("/api/subjects/1/lectures") >= {"id", "subject_id", "updated_at"}
    assert fields("/api/lectures/1") >= {"content", "id", "subject_id", "title", "updated_at"}
