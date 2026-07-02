from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", populate_by_name=True)

    db_path: str = "./data/rsb.db"

    # LLM — default provider is ollama (local, no API key needed for dev/demo).
    default_provider: str = "ollama"
    default_model: str = "qwen3.5:9b"
    llm_timeout: float = 120.0

    # provider keys — only needed when that provider is selected in the UI
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    google_api_key: str = ""
    ollama_base_url: str = "http://localhost:11434/v1"

    # academic spine
    openalex_base: str = "https://api.openalex.org"
    openalex_api_key: str = ""
    openalex_mailto: str = ""
    openalex_timeout: float = 20.0

    # web (secondary — NOT the academic spine)
    tavily_api_key: str = ""
    tavily_timeout: float = 20.0

    retrieve_k: int = 8

    # B12 — 'off' | 'record' | 'replay'. In replay the retrieval clients NEVER hit the network.
    fixture_mode: Literal["off", "record", "replay"] = Field("off", validation_alias="RSB_FIXTURE_MODE")


settings = Settings()

# Provider registry — name -> {base_url (OpenAI-compatible /chat/completions), key, models}.
# ponytail: one OpenAI-compatible HTTP path for every provider (Ollama, OpenAI, Google, Anthropic
# all expose a /v1/chat/completions shim). Native per-provider SDKs are a seam, add when a provider
# needs a quirk the compat endpoint can't express.
PROVIDERS: dict[str, dict] = {
    "ollama": {
        "base_url": settings.ollama_base_url,
        "key": "ollama",
        # native /api/chat so `think:false` actually lands — the OpenAI-compat /v1 shim ignores it and
        # qwen3.x reasoning models then emit thousands of reasoning tokens (Bigbrain's llm.py gotcha).
        "kind": "ollama_native",
        "models": ["qwen3.5:9b", "llama3.1:8b"],
    },
    "anthropic": {
        "base_url": "https://api.anthropic.com/v1",
        "key": settings.anthropic_api_key,
        "models": ["claude-opus-4-8", "claude-sonnet-5", "claude-haiku-4-5-20251001"],
    },
    "openai": {
        "base_url": "https://api.openai.com/v1",
        "key": settings.openai_api_key,
        "models": ["gpt-5", "gpt-5-mini", "o4-pro"],
    },
    "google": {
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "key": settings.google_api_key,
        "models": ["gemini-2.5-pro", "gemini-2.5-flash"],
    },
}
