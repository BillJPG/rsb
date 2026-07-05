import json

from app import db, pipeline


def test_verify_runs_after_grounded_and_persists():
    events = []

    def fake_complete(messages, **kw):
        c = messages[0]["content"]
        if "PASSAGE" in c:            # the judge call
            return "supported"
        return "A grounded claim [1]."

    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [{"source": "openalex", "work_id": "W1", "title": "T",
                                      "snippet": "supporting text", "url": "u1", "domain": "econ",
                                      "year": 2020}],
        complete=fake_complete, extract=None, stream=None, thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    r = pipeline.run_turn(c, query="q", mode="john", provider="ollama", model="m", deps=deps,
                          emit=events.append)
    grounded_i = next(i for i, e in enumerate(events) if e.get("event") == "grounded")
    check_i = next(i for i, e in enumerate(events) if e.get("event") == "citation_check")
    row = c.execute("SELECT citation_check_json FROM message WHERE id=?",
                    (r["message_id"],)).fetchone()
    c.close()
    assert check_i > grounded_i                       # verify runs AFTER grounded is emitted
    cc = json.loads(row["citation_check_json"])
    assert cc["faithfulness"] == 1.0 and cc["markers"][0]["n"] == 1
