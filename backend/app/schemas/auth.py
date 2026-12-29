from typing import Literal

from pydantic import BaseModel, Field


class SessionInfo(BaseModel):
    """Whether this browser is signed in."""

    # setup: there is no account yet
    state: Literal["setup", "signed_out", "signed_in"]
    # Whether Scio can only be used after signing in
    required: bool
    username: str | None = None
    other_sessions: int = 0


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
