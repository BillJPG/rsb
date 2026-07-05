from fastapi.testclient import TestClient

from app import deep, main


def test_research_endpoint(monkeypatch):
    def fake_research(conn, **kw):
        return {"thread_id": "t", "message_id": "m", "report": [{"text": "R [1].",
                "citations": [1]}], "citations": [{"n": 1, "url": "u"}], "rounds": 1,
                "n_sources": 1, "trace_id": "tr"}

    monkeypatch.setattr(deep, "research", fake_research)
    client = TestClient(main.app)
    resp = client.post("/research", json={"query": "big q"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["message_id"] == "m" and body["rounds"] == 1


def test_research_endpoint_502_on_failure(monkeypatch):
    def boom(conn, **kw):
        raise RuntimeError("dead")

    monkeypatch.setattr(deep, "research", boom)
    client = TestClient(main.app)
    resp = client.post("/research", json={"query": "q"})
    assert resp.status_code == 502
    assert "dead" in resp.json()["error"]


def test_research_stream_emits_events(monkeypatch):
    def fake_research(conn, *, emit=None, **kw):
        emit({"event": "stage", "stage": "deep_search", "label": "Round 1"})
        return {"thread_id": "t", "message_id": "m", "report": [], "citations": [],
                "rounds": 1, "n_sources": 0, "trace_id": "tr"}

    monkeypatch.setattr(deep, "research", fake_research)
    client = TestClient(main.app)
    with client.stream("POST", "/research/stream", json={"query": "q"}) as resp:
        text = "".join(chunk for chunk in resp.iter_text())
    assert '"deep_search"' in text
    assert '"deep_result"' in text
