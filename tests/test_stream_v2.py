"""Streaming path parity with run_turn: extract stage event + lane/clarify fields in done payload."""
import json

from app import db
from app.pipeline import Deps
from app.stream import stream_turn

_CANDS = [{"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
           "url": "u", "domain": "finance", "year": 2000, "authors": []}]


def _stub_complete(messages, **kw):
    if '"lane"' in messages[-1]["content"]:
        return '{"lane":"C","operator":"cause","confidence":0.9}'
    return ('{"grounded":[{"text":"t","work_id":"W1"}],'
            '"ungrounded":[{"text":"a","kind":"analogy"}],"trailing_question":"q?"}')


def _ext(t, cn, u):
    return {"schema_tag": "cascade", "skeleton": [{"relation": "CAUSES", "args": ["a", "b"]}],
            "role_bindings": {}, "operator": "mechanism", "goal": "explain",
            "confidence": {k: 0.9 for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
            "schema_lib_version": "1"}


def _events(deps, **kw):
    c = db.connect(":memory:")
    db.init_db(c)
    return c, [json.loads(l.removeprefix("data: "))
               for l in stream_turn(c, query="q", mode="joe", provider="p", model="m", deps=deps, **kw)]


def test_extract_stage_event_and_done_fields():
    c, evs = _events(Deps(retrieve=lambda q, k, cn: _CANDS, complete=_stub_complete, extract=_ext,
                          thread_conn=lambda: None))
    stages = [e["stage"] for e in evs if e["event"] == "stage"]
    assert "extract" in stages and "extracted" in stages
    assert stages.index("extract") > stages.index("gated")
    done = [e for e in evs if e["event"] == "done"][0]["payload"]
    assert done["extraction"]["schema_tag"] == "cascade"
    assert done["operator"] == "mechanism"                    # precedence applied in stream too
    assert done["analogy_opt_in"] is False
    row = c.execute("SELECT extractor_op FROM operator_disagreement_log").fetchone()
    assert row["extractor_op"] == "mechanism"


def test_stream_extraction_failure_is_contained():
    def boom(t, cn, u):
        raise ValueError("bad")
    c, evs = _events(Deps(retrieve=lambda q, k, cn: _CANDS, complete=_stub_complete, extract=boom,
                          thread_conn=lambda: None))
    done = [e for e in evs if e["event"] == "done"][0]["payload"]
    assert done["extraction"] is None and done["operator"] == "cause"
    labels = [e.get("label", "") for e in evs if e.get("stage") == "extracted"]
    assert any("failed" in l for l in labels)                 # surfaced to the user, not hidden


def test_client_disconnect_joins_worker_before_return():
    """A mid-stream disconnect (GeneratorExit via gen.close()) must still JOIN the worker thread
    before stream_turn returns — otherwise the caller's `finally: conn.close()` can close the
    request conn while the worker is still running turn.run on it."""
    c = db.connect(":memory:")
    db.init_db(c)
    gen = stream_turn(c, query="q", mode="joe", provider="p", model="m",
                      deps=Deps(retrieve=lambda q, k, cn: _CANDS, complete=_stub_complete,
                                extract=_ext, thread_conn=lambda: None))
    for _ in range(3):                                        # pull a few events…
        next(gen)
    gen.close()                                               # …then the client drops mid-stream
    # the generator returned only after t.join(): the conn is safe to use/close, and the worker
    # completed ALL its writes (assistant message row exists) before close() came back.
    assert c.execute("SELECT 1").fetchone()[0] == 1
    n = c.execute("SELECT COUNT(*) AS n FROM message WHERE role='assistant'").fetchone()["n"]
    assert n == 1
