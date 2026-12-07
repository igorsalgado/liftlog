"""Application settings loaded from environment variables and the repo-root `.env`."""

from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    env: Literal["development", "preview", "production"] = "development"
    app_name: str = "Treino"
    database_url: str = ""
    turso_auth_token: str = ""
    google_client_id: str = ""
    jwt_secret: str = ""
    session_days: int = 30
    allowed_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    dev_login_enabled: bool = False
    version: str = Field(
        default="dev",
        validation_alias=AliasChoices("GIT_SHA", "VERCEL_GIT_COMMIT_SHA", "version"),
    )

    @field_validator("allowed_emails", mode="before")
    @classmethod
    def _split_emails(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
