from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    db_path: str = "./data/rsb.db"

    # LLM — default provider is ollama (local, no API key needed for dev/demo).
    default_provider: str = "ollama"
    default_model: str = "qwen3.5:9b"
    llm_timeout: float = 120.0
    # hard generation cap — no RSB call legitimately needs more; bounds pathological decode loops
    # (qwen3.5:27b deterministically enters an unbounded decode on certain extraction prompts and
    # runs until the HTTP timeout without this)
    llm_num_predict: int = 2048

    # B1 extraction model — R2-gate-passing model. qwen3.5:9b hit a tier1 archetype-discrimination
    # ceiling (real ~0.60); qwen3.5:27b clears the gate. See OPEN_QUESTIONS.md resolved row.
    extract_provider: str = "ollama"
    extract_model: str = "qwen3.5:27b"
    extract_timeout: float = 300.0
    # Task 6 two-phase turn: how long the grounded output may wait on the async 27b extraction at
    # join. Timeout → extraction None + honest bridge_note; the already-emitted grounded is untouched.
    extract_join_timeout: float = 240.0

    # B6 — below this gate confidence the lane defaults to B (fail-safe in both directions)
    gate_conf_threshold: float = 0.6
    # clarify chips offered when extractor operator/goal confidence is below this
    clarify_conf_threshold: float = 0.5

    # B3 — systematicity threshold for Lane-B garnish gate + bridge ranking (tuned later by eval)
    systematicity_threshold: float = 0.5

    # provider keys — only needed when that provider is selected in the UI
    anthropic_api_key: str = ""
    openai_api_key: str = ""
    google_api_key: str = ""
    openrouter_api_key: str = ""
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
    embed_model: str = "nomic-embed-text"

    rerank_enabled: bool = True
    rerank_k: int = 6  # how many candidates survive rerank into synthesis

    # Phase 2 content fetch — top fetch_k candidate URLs get full-text fetched + span-chunked
    fetch_enabled: bool = True
    fetch_k: int = 5
    fetch_timeout: float = 5.0
    page_cache_ttl_days: int = 7
    fetch_user_agent: str = "RSB-research/0.1 (+research tool; contact via repo)"

    # Phase 3 heuristic model router — OFF by default: with no hosted keys, deep=27b adds ~20s+
    # synthesis latency per routed turn; flip on after a latency eval or when hosted keys land.
    route_enabled: bool = False
    route_fast_model: str = "qwen3.5:9b"
    route_deep_model: str = "qwen3.5:27b"

    # Phase 3 sub-query decomposition (lanes B/C only — Lane A keeps its
    # first-token budget)
    decompose_enabled: bool = True

    # Phase 4 deep-research loop — HARD budgets; the loop can never exceed these
    deep_max_rounds: int = 3
    deep_max_sources: int = 24
    deep_synth_k: int = 10

    # Phase 5 faithfulness verifier — LLM-as-judge entailment per cited
    # sentence (advisory only)
    verify_enabled: bool = True

    # B9 graduation thresholds (spec placeholders — tuned from the feedback
    # flywheel)
    grad_min_nodes: int = 30
    grad_min_schema_tags: int = 5
    grad_min_surprise_useful: float = 0.5
    # B8 push caps — engine is DARK by default (auto-push on insertion is an
    # F6/opt-in seam)
    push_session_cap: int = 3
    push_cooldown_days: int = 30
    push_enabled: bool = False

    # B4 cache — cache entries older than this (days) are treated as misses and re-fetched
    cache_ttl_days: int = 7

    # B4 Fix-B intent gating — enable/disable relevance filtering
    fixb_enabled: bool = True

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
    # OpenRouter — OpenAI-compatible aggregator (one key, ~300 models). Uses the generic cloud path
    # in llm.chat (Bearer auth). `models` is a curated starter list for the picker; ANY OpenRouter
    # model slug also works by passing it as `model` on /chat (ChatIn.model is a free string).
    "openrouter": {
        "base_url": "https://openrouter.ai/api/v1",
        "key": settings.openrouter_api_key,
        # FREE-first (OpenRouter ':free' variants — $0, rate-limited). Verified live on the public
        # /models endpoint 2026-07-06. Free slugs rotate; refresh from https://openrouter.ai/api/v1/models
        # (filter pricing.prompt=="0"). ANY OpenRouter slug also works via the `model` field on /chat.
        "models": [
            "meta-llama/llama-3.3-70b-instruct:free",
            "nousresearch/hermes-3-llama-3.1-405b:free",
            "openai/gpt-oss-120b:free",
            "qwen/qwen3-next-80b-a3b-instruct:free",
            "google/gemma-4-31b-it:free",
            "nvidia/nemotron-3-super-120b-a12b:free",
            "openrouter/free",
            # paid (top quality — pick when free-tier limits bite)
            "anthropic/claude-3.5-sonnet",
            "openai/gpt-4o-mini",
        ],
    },
}
