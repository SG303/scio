from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_serializer

from app.services.study_day import as_utc


class SessionInfo(BaseModel):
    """Whether this browser is signed in."""

    # setup: there is no account yet
    state: Literal["setup", "signed_out", "signed_in"]
    # Always, since 0.24.0. Pages from before, still open or in the cache of the
    # service worker, show the sign-in only when this is set.
    required: Literal[True] = True
    username: str | None = None
    other_sessions: int = 0
    # For devices that have not chosen one; None: the browser decides
    default_language: Literal["de", "en"] | None = None


# Upper limits only keep the work small; the rules are in services/auth.py
class SetupRequest(BaseModel):
    code: str = Field(max_length=100)
    username: str = Field(max_length=200)
    password: str = Field(max_length=1000)


class SignInRequest(BaseModel):
    username: str = Field(max_length=200)
    password: str = Field(max_length=1000)


class ChangePasswordRequest(BaseModel):
    current: str = Field(max_length=1000)
    password: str = Field(max_length=1000)


class ApiKeyInfo(BaseModel):
    """What the settings show about a key; the key itself is never read again."""

    id: int
    name: str
    created_at: datetime
    last_used_at: datetime | None

    @field_serializer("created_at", "last_used_at")
    def in_utc(self, value: datetime | None) -> str | None:
        return value and as_utc(value).isoformat()

    class Config:
        from_attributes = True


class ApiKeyCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class ApiKeyCreated(ApiKeyInfo):
    # Shown once, right after creating it
    key: str
