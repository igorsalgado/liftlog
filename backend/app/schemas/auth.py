import re

from pydantic import BaseModel, Field, field_validator

from app.schemas.user import UserOut

# Deliberately simple: `EmailStr` would need the extra `email-validator` dependency.
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class GoogleLoginIn(BaseModel):
    credential: str = Field(min_length=1, max_length=8192)


class DevLoginIn(BaseModel):
    email: str = Field(max_length=320)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not _EMAIL.fullmatch(value):
            raise ValueError("invalid e-mail address")
        return value


class LoginOut(BaseModel):
    user: UserOut
