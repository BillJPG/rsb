"""Keep the offline suite offline.

The Task-6 bridge phase calls `retrieve.frame_candidates` → `openalex.search` directly (not through
an injected dep — that's the brief's flow, and the verbatim `test_turn.py` doesn't stub it). With a
real OPENALEX_API_KEY present in `.env`, that would fire real HTTP during the suite. Every retrieval
client degrades OPEN on error, so the tests still pass either way — but we don't want the suite's
speed or determinism riding on the network. Clearing the two retrieval keys makes `do_fetch` raise
immediately (caught → empty candidates), so external retrieval is a deterministic no-op in tests.

A test that genuinely wants the real key path (e.g. test_fixtures record/replay) monkeypatches the
key back inside its own body — that override runs after this fixture and wins.
"""
import pytest

from app.config import settings


@pytest.fixture(autouse=True)
def _no_external_retrieval(monkeypatch):
    monkeypatch.setattr(settings, "openalex_api_key", "", raising=False)
    monkeypatch.setattr(settings, "tavily_api_key", "", raising=False)
