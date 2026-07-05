from .config import settings

# Phase 3 model router — a RULE, not a model (report: "start as a rule/LLM flag; graduate to a
# learned router once you have labeled traffic"). Signals: multi-part/comparative phrasing, length.

_DEEP_MARKERS = (
    " vs ", " versus ", "compare", "difference between", "trade-off", "tradeoff",
    "why does", "why do", "how does", "how do", "explain how", "relationship between",
)


def route(query: str) -> str:
    """'fast' | 'deep' — cheap complexity heuristic on the raw query text."""
    q = f" {(query or '').lower().strip()} "
    if len(q.split()) > 12 or q.count("?") > 1 or any(m in q for m in _DEEP_MARKERS):
        return "deep"
    return "fast"


def pick_model(query: str, provider: str, requested: str | None) -> str:
    """The routed model for this turn, or '' to keep the caller's existing default logic.

    An explicit request always wins; routing applies only to default-model ollama turns.
    """
    if requested:
        return requested
    if not settings.route_enabled or provider != "ollama":
        return ""
    return settings.route_deep_model if route(query) == "deep" else settings.route_fast_model
