"""Every error has a code for the interface, next to the English message."""

import httpx
import pytest
from auth_helpers import set_up

from app.errors import UserError, api_error
from app.services import openrouter_client


def test_an_answer_carries_code_message_and_values(scio):
    browser = set_up(scio)
    subject = browser.post("/api/subjects", json={"title": "Astronomy"}).json()
    browser.post(f"/api/subjects/{subject['id']}/lectures", json={"title": "The moon"})

    refused = browser.delete(f"/api/subjects/{subject['id']}")

    assert refused.status_code == 409
    assert refused.json() == {
        "detail": "This subject still has 1 lecture(s). Delete them first.",
        "code": "subject_has_lectures",
        "params": {"count": 1},
    }


def test_the_code_of_a_service_wins_over_the_general_one():
    known = api_error(
        500, UserError("ai_unreadable", "no JSON"), "generation_failed", "Failed: no JSON"
    )
    assert (known.code, known.detail, known.params) == ("ai_unreadable", "Failed: no JSON", {})

    unknown = api_error(500, ValueError("odd"), "generation_failed")
    assert (unknown.code, unknown.detail, unknown.params) == (
        "generation_failed",
        "odd",
        {"reason": "odd"},
    )


@pytest.mark.parametrize(
    ("status", "code"), [(402, "openrouter_credit"), (500, "openrouter_error")]
)
async def test_used_up_credit_has_its_own_code(monkeypatch, status, code):
    async def answer(*args):
        return httpx.Response(status, text="no")

    async def key():
        return "key"

    monkeypatch.setattr(openrouter_client, "_post", answer)
    monkeypatch.setattr(openrouter_client, "load_effective_key", key)
    with pytest.raises(UserError) as error:
        await openrouter_client.chat_completion_json("some/model", "system", "user", 0.1)
    assert error.value.code == code
