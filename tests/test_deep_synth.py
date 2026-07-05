import json

from app import db, deep, pipeline


def _cand(url, wid=None):
    return {"source": "web" if wid is None else "openalex", "work_id": wid, "title": f"T {url}",
            "snippet": f"snip {url}", "url": url, "domain": "web", "year": None}


def test_research_synthesizes_and_persists():
    def fake_retrieve(q, k, conn):
        return [_cand("u1", "W1"), _cand("u2")]

    calls = {"n": 0}

    def fake_complete(m, **kw):
        calls["n"] += 1
        content = m[0]["content"]
        if "sufficient" in content:
            return '{"sufficient": true, "new_queries": []}'
        return "Report finding one [1]. And two [2]."

    deps = pipeline.Deps(retrieve=fake_retrieve, complete=fake_complete, extract=None,
                         stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="big q", deps=deps, provider="ollama", model="m")
    assert r["message_id"]
    assert len(r["report"]) >= 1
    assert [ct["n"] for ct in r["citations"]] == [1, 2]
    assert r["citations"][1]["url"] == "u2"  # web candidate cited — deep mode numbers everything
    row = c.execute("SELECT lane, mode, grounded_json FROM message WHERE id=?",
                    (r["message_id"],)).fetchone()
    c.close()
    assert row["lane"] == "deep"
    g = json.loads(row["grounded_json"])
    assert g["citations"][0]["n"] == 1


def test_research_synth_failure_raises_structured():
    def fake_retrieve(q, k, conn):
        return [_cand("u1")]

    def fake_complete(m, **kw):
        if "sufficient" in m[0]["content"]:
            return '{"sufficient": true, "new_queries": []}'
        raise RuntimeError("synthesis model down")

    deps = pipeline.Deps(retrieve=fake_retrieve, complete=fake_complete, extract=None,
                         stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    try:
        deep.research(c, query="q", deps=deps, provider="ollama", model="m")
        raised = False
    except RuntimeError:
        raised = True
    c.close()
    assert raised  # a dead synthesis surfaces loudly; the endpoint maps it to 502
