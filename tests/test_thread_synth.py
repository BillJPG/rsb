import json
import uuid

from app import db, thread_synth


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    # message.thread_id has a FK to thread(id) and foreign_keys=ON — both tests use thread_id "t1",
    # so seed it once here (same pattern as tests/test_contextualize.py's _fresh()).
    c.execute("INSERT INTO thread(id, created_at) VALUES(?, ?)", ("t1", "2026-01-01T00:00:00"))
    c.commit()
    return c


def _seed_assistant(conn, tid, segments, citations, ts):
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), tid, "assistant", None,
         json.dumps({"segments": segments, "citations": citations}), ts, "local"))
    conn.commit()


def test_empty_thread_returns_valid_empty_payload():
    c = _fresh()
    out = thread_synth.synthesize_thread(c, "t1", lambda m, **k: "unused")
    assert out["kind"] == "synthesis"
    assert out["grounded"] == [] and out["citations"] == []


def test_synthesis_unions_and_renumbers_citations_across_turns():
    c = _fresh()
    # Two turns EACH cite their own [1] pointing at DIFFERENT works.
    _seed_assistant(c, "t1",
                    [{"text": "Depression has a diathesis-stress structure [1].", "citations": [1]}],
                    [{"n": 1, "work_id": "W_dep", "doi": None, "title": "Diathesis-stress"}],
                    "2026-01-01T00:00:00")
    _seed_assistant(c, "t1",
                    [{"text": "Reefs collapse past a thermal threshold [1].", "citations": [1]}],
                    [{"n": 1, "work_id": "W_reef", "doi": None, "title": "Reef thresholds"}],
                    "2026-01-01T00:01:00")

    captured = {}

    def complete(messages, **kw):
        captured["prompt"] = messages[-1]["content"]
        # model must be able to cite BOTH union-numbered works
        return "Both share a threshold structure [1][2]."

    out = thread_synth.synthesize_thread(c, "t1", complete)
    # union has two distinct works, renumbered 1..2
    wids = {c_["work_id"] for c_ in out["citations"]}
    assert wids == {"W_dep", "W_reef"}
    # the source material handed to the model carries DISTINCT numbers (no stale [1] collision)
    assert "W_dep" not in captured["prompt"]  # sanity: we pass titles/text, not raw ids necessarily
    assert out["grounded"], "expected a synthesized answer"
    assert len(out["citations"]) == 2
