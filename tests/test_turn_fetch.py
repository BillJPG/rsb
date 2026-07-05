from app import db, pipeline

_CANDS = [
    {"source": "web", "work_id": None, "title": "W", "snippet": "thin snip",
     "url": "u1", "domain": "web", "year": None},
]


def test_enrich_deps_called_and_snippet_flows(monkeypatch):
    calls = {}

    def fake_enrich(query, cands, conn):
        calls["n_in"] = len(cands)
        return [{**c, "snippet": "RICH SPAN TEXT", "enriched": True} for c in cands]

    seen = {}

    def fake_complete(messages, **kw):
        seen["prompt"] = messages[0]["content"]
        return "Answer [1]."

    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [dict(c) for c in _CANDS],
        complete=fake_complete,
        extract=None, stream=None, thread_conn=lambda: None, enrich=fake_enrich,
    )
    c = db.connect(":memory:")
    db.init_db(c)
    pipeline.run_turn(c, query="q", mode="john", provider="ollama", model="m",
                      deps=deps, focus_mode="web")
    c.close()
    assert calls["n_in"] == 1
    assert "RICH SPAN TEXT" in seen["prompt"]  # enriched snippet reached synthesis
