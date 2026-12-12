"""Application settings loaded from environment variables and the repo-root `.env`."""

import logging
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit

from pydantic import AliasChoices, AnyHttpUrl, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

logger = logging.getLogger(__name__)

REPO_ROOT = Path(__file__).resolve().parents[2]

# Value shipped in `.env.example`; never acceptable in production.
JWT_SECRET_PLACEHOLDER = "troque-por-openssl-rand-hex-32"
MIN_JWT_SECRET_LENGTH = 32
MCP_PATH = "/api/v1/mcp"
McpMode = Literal["off", "demo", "oauth"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    env: Literal["development", "preview", "production"] = "development"
    app_name: str = "LiftLog"
    database_url: str = ""
    turso_auth_token: SecretStr = SecretStr("")
    google_client_id: str = ""
    jwt_secret: SecretStr = SecretStr("")
    session_days: int = 30
    # Write requests per user per minute (best-effort, per process: ADR-11).
    rate_limit_per_minute: int = Field(default=60, ge=1)
    allowed_emails: Annotated[list[str], NoDecode] = Field(default_factory=list)
    dev_login_enabled: bool = False
    # Expose `Server-Timing` (db/total) outside non-production environments too.
    server_timing: bool = False
    mcp_mode: McpMode | None = None
    mcp_resource_url: AnyHttpUrl | None = None
    mcp_oauth_issuer: AnyHttpUrl | None = None
    mcp_introspection_url: AnyHttpUrl | None = None
    mcp_introspection_client_id: str = ""
    mcp_introspection_client_secret: SecretStr = SecretStr("")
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

    @property
    def effective_mcp_mode(self) -> McpMode:
        return self.mcp_mode or ("demo" if self.env == "preview" else "off")

    @model_validator(mode="after")
    def _check_mcp_settings(self) -> Self:
        mode = self.effective_mcp_mode
        if mode == "demo" and self.env == "production":
            raise ValueError("MCP_MODE=demo is only available outside production")
        if mode != "oauth":
            return self

        urls = {
            "MCP_RESOURCE_URL": self.mcp_resource_url,
            "MCP_OAUTH_ISSUER": self.mcp_oauth_issuer,
            "MCP_INTROSPECTION_URL": self.mcp_introspection_url,
        }
        for name, url in urls.items():
            if (
                url is None
                or url.scheme != "https"
                or url.username is not None
                or url.password is not None
                or url.query is not None
                or url.fragment is not None
            ):
                raise ValueError(
                    f"{name} must be an HTTPS URL without credentials, query or fragment"
                )
        if urlsplit(str(self.mcp_resource_url)).path != MCP_PATH:
            raise ValueError(f"MCP_RESOURCE_URL must end in {MCP_PATH}")
        if not self.mcp_introspection_client_id.strip():
            raise ValueError("MCP_INTROSPECTION_CLIENT_ID must be set when MCP_MODE=oauth")
        if not self.mcp_introspection_client_secret.get_secret_value().strip():
            raise ValueError("MCP_INTROSPECTION_CLIENT_SECRET must be set when MCP_MODE=oauth")
        return self

    @model_validator(mode="after")
    def _check_auth_settings(self) -> Self:
        """Fail fast on unsafe deployed auth config; relax only in development.

        Preview and production run as serverless functions: an ephemeral secret would
        differ per instance and break sessions, so both require a real JWT_SECRET.
        Dev login stays allowed in preview (CONTRACT §8.7), never in production.
        """
        secret = self.jwt_secret.get_secret_value().strip()
        if self.env in ("preview", "production"):
            problems: list[str] = []
            if not secret:
                problems.append(f"JWT_SECRET must be set when ENV={self.env}")
            elif secret == JWT_SECRET_PLACEHOLDER:
                problems.append("JWT_SECRET is still the .env.example placeholder")
            elif len(secret) < MIN_JWT_SECRET_LENGTH:
                problems.append(f"JWT_SECRET must have at least {MIN_JWT_SECRET_LENGTH} characters")
            if self.env == "production":
                if self.dev_login_enabled:
                    problems.append("DEV_LOGIN_ENABLED must be false when ENV=production")
                if not self.google_client_id.strip():
                    problems.append("GOOGLE_CLIENT_ID must be set when ENV=production")
            if problems:
                raise ValueError(f"Invalid {self.env} configuration: " + "; ".join(problems))
        elif not secret:
            # Development convenience: an ephemeral secret generated at startup. Sessions
            # do not survive a restart (and differ per process), which is fine locally.
            logger.warning(
                "JWT_SECRET is empty: using an ephemeral secret; sessions end on every restart"
            )
            self.jwt_secret = SecretStr(secrets.token_urlsafe(48))
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
