from fastapi.testclient import TestClient
from app import main, pipeline


def test_chat_completions_shape(monkeypatch):
    def fake_run_turn(conn, **kw):
        return {
            "grounded": [{"text": "Answer [1].", "citations": [1]}],
            "citations": [{"n": 1, "work_id": "W1", "title": "T", "url": "https://x"}],
            "trace_id": "tr", "thread_id": "th", "message_id": "m",
        }
    monkeypatch.setattr(pipeline, "run_turn", fake_run_turn)
    client = TestClient(main.app)
    resp = client.post("/v1/chat/completions",
                       json={"messages": [{"role": "user", "content": "hi"}], "focus_mode": "web"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["choices"][0]["message"]["content"].startswith("Answer")
    assert body["citations"] == ["https://x"]
    assert body["search_results"][0]["url"] == "https://x"
