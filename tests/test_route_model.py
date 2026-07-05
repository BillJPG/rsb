from app import route_model
from app.config import settings


def test_route_short_lookup_is_fast():
    assert route_model.route("what is RRF") == "fast"


def test_route_comparative_is_deep():
    assert route_model.route("compare BM25 and dense retrieval for recall") == "deep"


def test_route_long_query_is_deep():
    q = "how does funding rate volatility drive liquidation cascade dynamics"
    assert route_model.route(q) == "deep"


def test_pick_model_respects_explicit_request(monkeypatch):
    monkeypatch.setattr(settings, "route_enabled", True)
    assert route_model.pick_model("compare a and b", "ollama", "my-model") == "my-model"


def test_pick_model_disabled_returns_empty(monkeypatch):
    monkeypatch.setattr(settings, "route_enabled", False)
    assert route_model.pick_model("compare a and b", "ollama", None) == ""


def test_pick_model_routes_when_enabled(monkeypatch):
    monkeypatch.setattr(settings, "route_enabled", True)
    assert route_model.pick_model("compare a and b", "ollama", None) == settings.route_deep_model
    assert route_model.pick_model("what is x", "ollama", None) == settings.route_fast_model


def test_pick_model_non_ollama_returns_empty(monkeypatch):
    monkeypatch.setattr(settings, "route_enabled", True)
    assert route_model.pick_model("compare a and b", "openai", None) == ""
