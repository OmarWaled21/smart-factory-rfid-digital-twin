"""Application settings loaded from environment variables with safe local defaults."""

from functools import lru_cache
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application configuration."""

    app_name: str = "smart-factory-rfid-digital-twin"
    app_env: str = "development"
    database_url: str = "sqlite:///./smart_factory.db"
    cors_origins: List[str] = ["http://localhost:5173", "http://localhost:3000"]
    recent_scans_limit: int = 50

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
