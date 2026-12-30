"""Errors with a stable code next to the English message.

The message is for people who read the API; the interface turns the code into
text in the language of the device (frontend/src/lib/i18n/errors.de.ts). Codes
never change their meaning, messages may.
"""

from fastapi import HTTPException


class ApiError(HTTPException):
    """The answer of a route; `params` are the values the text needs."""

    def __init__(self, status_code: int, code: str, detail: str, **params: object):
        super().__init__(status_code=status_code, detail=detail)
        self.code = code
        self.params = params


class UserError(ValueError):
    """Raised by a service with a message written for the user."""

    def __init__(self, code: str, message: str, **params: object):
        super().__init__(message)
        self.code = code
        self.params = params


def api_error(status_code: int, error: Exception, code: str, detail: str | None = None) -> ApiError:
    """The answer to an error of a service: its own code, otherwise `code`
    with the original message as the reason."""
    detail = detail or str(error)
    if isinstance(error, UserError):
        return ApiError(status_code, error.code, detail, **error.params)
    return ApiError(status_code, code, detail, reason=str(error))
