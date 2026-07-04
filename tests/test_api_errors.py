"""Phase 3b final review: /chat and /chat/regenerate must never 500 raw on an unexpected exception.

The stream path (`/chat/stream`) already had an SSE error-event boundary (Task 6). The two
non-streaming endpoints did not — an exception inside `pipeline.run_turn` / `turn.regenerate`
propagated straight through FastAPI as a bare 500. Both now log the full traceback and return a
structured 502 `{"error": ...}` body (zero-silent-failure: never swallowed, never raw).

`turn.regenerate`'s `ValueError` (missing message/trace) still maps to 404 — asserted here too since
`tests/test_regenerate.py` only exercises `turn.regenerate` directly, never through the HTTP layer.
"""
from fastapi.testclient import TestClient

from app import main
from app.config import settings


def _client(monkeypatch, tmp_path):
    # Isolate from the real ./data/rsb.db — startup still runs init_db, just against a scratch file.
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "test_api_errors.db"))
    return TestClient(main.app)


def test_chat_returns_502_with_structured_error_on_unexpected_exception(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path)

    def boom(*a, **kw):
        raise RuntimeError("pipeline exploded")

    monkeypatch.setattr(main.pipeline, "run_turn", boom)
    resp = client.post("/chat", json={"query": "why do communities collapse?"})
    assert resp.status_code == 502
    assert resp.json() == {"error": "pipeline exploded"}


def test_chat_regenerate_returns_502_with_structured_error_on_unexpected_exception(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path)

    def boom(*a, **kw):
        raise RuntimeError("regenerate exploded")

    monkeypatch.setattr(main.turn, "regenerate", boom)
    resp = client.post("/chat/regenerate", json={"message_id": "m1", "mode": "john"})
    assert resp.status_code == 502
    assert resp.json() == {"error": "regenerate exploded"}


def test_chat_regenerate_value_error_still_maps_to_404(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path)

    def missing(*a, **kw):
        raise ValueError("message not found")

    monkeypatch.setattr(main.turn, "regenerate", missing)
    resp = client.post("/chat/regenerate", json={"message_id": "does-not-exist", "mode": "john"})
    assert resp.status_code == 404
