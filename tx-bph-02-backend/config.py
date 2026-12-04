"""Centralized configuration loaded from .env for TX-BPH-02."""

from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env."""

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: str = "development"
    allow_demo_endpoints: bool = True
    ml_residual_enabled: bool = True
    replay_mode: bool = False
    mqtt_enabled: bool = False
    mqtt_broker_host: str = "localhost"
    mqtt_broker_port: int = 1883
    device_api_key: str = "tx-bph-02-dev-key"
    qa_api_key: str = "tx-bph-02-qa-dev-key"
    cors_allow_origins: str = "*"

    database_url: str = f"sqlite:///{(BASE_DIR / 'coldchain.db').as_posix()}"
    redis_url: str = "redis://localhost:6379/0"

    open_meteo_base_url: str = "https://api.open-meteo.com/v1/forecast"
    osrm_base_url: str = "https://router.project-osrm.org/route/v1/driving"
    osrm_timeout_seconds: float = 2.0
    mapbox_access_token: str = ""


def get_settings() -> Settings:
    """Return fresh settings instance (reads current env + .env)."""
    return Settings()
