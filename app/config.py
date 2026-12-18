"""Settings from environment variables / `.env`.

Local dev uses relative paths (./data); the Pi's .env sets absolute ones.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    port: int = 8043
    # Persistent files (SQLite databases, uploads...). Deploys never overwrite this folder.
    data_dir: Path = Path("./data")


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    return settings
