from fastapi.testclient import TestClient

from app import main
from app.config import PROVIDERS, settings


def test_openrouter_registered():
    p = PROVIDERS["openrouter"]
    assert p["base_url"] == "https://openrouter.ai/api/v1"
    assert p["models"], "openrouter must offer at least one model to pick"
    # key is wired from settings (empty until the user fills OPENROUTER_API_KEY)
    assert p["key"] == settings.openrouter_api_key


def test_openrouter_listed_in_providers_endpoint():
    client = TestClient(main.app)
    body = client.get("/providers").json()
    orouter = next(p for p in body["providers"] if p["id"] == "openrouter")
    # at least one FREE model is offered (the user's requirement)
    assert any(m.endswith(":free") or m == "openrouter/free" for m in orouter["models"])
    # has_key reflects whether the key is set (False with an empty key)
    assert orouter["has_key"] is bool(settings.openrouter_api_key)


def test_openrouter_uses_generic_openai_compat_path():
    # no ollama_native 'kind' -> llm.chat takes the OpenAI-compatible /chat/completions branch
    assert "kind" not in PROVIDERS["openrouter"]
