import json

from app import db, deep, pipeline


def _cand(url, wid=None, domain="economics"):
    return {"source": "web" if wid is None else "openalex", "work_id": wid, "title": f"T {url}",
            "snippet": f"snip {url}", "url": url, "domain": domain, "year": None}


_EXT = {"schema_tag": "cascade", "skeleton": [{"relation": "TRIGGERS", "args": ["a", "b"]}],
        "role_bindings": {"agent": "x"}, "operator": "explain", "goal": "understand",
        "confidence": {"operator": 0.9, "goal": 0.9}}


def _complete_router(m, **kw):
    content = m[0]["content"]
    if "sufficient" in content:
        return '{"sufficient": true, "new_queries": []}'
    if "natively occur" in content:
        return '{"near": ["economics"], "far": ["ecology"]}'
    if "NATIVE question" in content:
        return '{"query": "how do predator collapses cascade through food webs"}'
    if "bridge_claim" in content:
        return ('{"bridge_claim": "X plays the role of Y in your terms", "ungrounded": [],'
                ' "trailing_question": null, "related_followups": ["a", "b", "c"]}')
    return "Report [1]."


def test_deep_bridge_success(monkeypatch):
    monkeypatch.setattr(deep.retrieve, "frame_candidates",
                        lambda reframed, k, conn: [_cand("uf", "WF", domain="ecology")])
    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [_cand("u1", "W1")],
        complete=_complete_router,
        extract=lambda text, conn, user_id: _EXT,
        stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="why do markets crash", deps=deps, provider="ollama", model="m")
    assert r["bridge"] is not None
    assert r["bridge"]["kind"] == "analogy"
    row = c.execute("SELECT bridge_json FROM message WHERE id=?", (r["message_id"],)).fetchone()
    c.close()
    assert json.loads(row["bridge_json"])["claim"]


def test_deep_bridge_degrades_without_extractor():
    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [_cand("u1", "W1")],
        complete=lambda m, **kw: ('{"sufficient": true, "new_queries": []}'
                                  if "sufficient" in m[0]["content"] else "Report [1]."),
        extract=None, stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="q", deps=deps, provider="ollama", model="m")
    row = c.execute("SELECT bridge_json, bridge_note FROM message WHERE id=?",
                    (r["message_id"],)).fetchone()
    c.close()
    assert r["bridge"] is None
    assert r["bridge_note"] == "bridge search didn't complete"
    assert row["bridge_json"] is None and row["bridge_note"] == "bridge search didn't complete"
