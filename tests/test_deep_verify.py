import json

from app import db, deep, pipeline


def test_deep_report_is_verified_and_persisted():
    def fake_complete(m, **kw):
        c = m[0]["content"]
        if "sufficient" in c:
            return '{"sufficient": true, "new_queries": []}'
        if "PASSAGE" in c:
            return "supported"
        return "Report claim [1]."

    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [{"source": "openalex", "work_id": "W1", "title": "T",
                                      "snippet": "supporting", "url": "u1", "domain": "e",
                                      "year": 2020}],
        complete=fake_complete, extract=None, stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="q", deps=deps, provider="ollama", model="m")
    row = c.execute("SELECT citation_check_json FROM message WHERE id=?",
                    (r["message_id"],)).fetchone()
    c.close()
    assert r["citation_check"]["faithfulness"] == 1.0
    assert json.loads(row["citation_check_json"])["markers"][0]["n"] == 1
