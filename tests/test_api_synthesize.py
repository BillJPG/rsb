import json
import uuid

from fastapi.testclient import TestClient

from app import db, main
from app.config import settings
from app import pipeline


def _seed(conn, tid):
    conn.execute("INSERT INTO thread(id,title,mode,provider,model,created_at,user_id) "
                 "VALUES(?,?,?,?,?,?,?)", (tid, "t", "joe", "ollama", "m", "2026-01-01", "local"))
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), tid, "assistant", None,
         json.dumps({"segments": [{"text": "A fact [1].", "citations": [1]}],
                     "citations": [{"n": 1, "work_id": "W1", "doi": None, "title": "Src"}]}),
         "2026-01-01T00:00:00", "local"))
    conn.commit()


def test_synthesize_endpoint_returns_synthesis(monkeypatch, tmp_path):
    dbp = str(tmp_path / "t.db")
    monkeypatch.setattr(settings, "db_path", dbp)
    c = db.connect(dbp); db.init_db(c); _seed(c, "t1"); c.close()

    # stub deps so no real LLM/network fires
    class _D:
        complete = staticmethod(lambda messages, **kw: "Synthesized [1].")
    monkeypatch.setattr(pipeline, "default_deps", lambda p, m: _D())

    r = TestClient(main.app).post("/threads/t1/synthesize", json={})
    assert r.status_code == 200
    body = r.json()
    assert body["kind"] == "synthesis"
    assert body["citations"][0]["work_id"] == "W1"


def test_synthesize_unknown_thread_is_404(monkeypatch, tmp_path):
    dbp = str(tmp_path / "t.db")
    monkeypatch.setattr(settings, "db_path", dbp)
    c = db.connect(dbp); db.init_db(c); c.close()
    r = TestClient(main.app).post("/threads/nope/synthesize", json={})
    assert r.status_code == 404
