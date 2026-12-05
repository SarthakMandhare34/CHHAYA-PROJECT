from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_ENV = Path(__file__).resolve().parents[1] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(_BACKEND_ENV), env_file_encoding="utf-8", extra="ignore")

    app_env: str = "development"
    log_level: str = "INFO"
    frontend_origin: str = "http://localhost:5173,http://localhost:8443"

    database_url: str = "sqlite:///./chhaya_local.db"
    use_postgis: bool = False

    gee_project: str = ""
    gee_service_account: str = ""
    gee_key_file: str = ""

    priority_weight_lst: float = 0.40
    priority_weight_ndvi: float = 0.30
    priority_weight_pop: float = 0.20
    priority_weight_vulnerable: float = 0.10

    target_ndvi: float = 0.40
    canopy_per_tree_m2: float = 20.0

    nominatim_user_agent: str = "CHHAYA-UrbanHeat/0.1 (contact@chhaya.example.org)"
    geocoder_provider: str = "nominatim"
    cache_ttl_weather_sec: int = 2700
    cache_ttl_power_sec: int = 86400
    cache_ttl_overpass_sec: int = 604800

    groq_api_key: str = ""
    groq_model: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    ai_timeout_seconds: float = 15.0
    ai_max_output_tokens: int = 600

    enable_official_wards: bool = False
    hotspot_lst_sd: float = 1.0
    allowed_radii_km: str = "1,3,5,10"
    default_radius_km: float = 3.0
    h3_res_small: int = 9
    h3_res_large: int = 8
    snap_meters: float = 500.0

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_from_name: str = "CHHAYA Urban Greening"
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False
    smtp_timeout_seconds: float = 15.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
