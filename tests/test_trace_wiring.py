"""B11 AC: a full run is reconstructable stage-by-stage from traces alone."""
from app import db, trace
from app.pipeline import Deps, run_turn

_CANDS = [
    {"source": "openalex", "work_id": "W1", "title": "Kelly criterion", "snippet": "bet sizing",
     "url": "https://doi/kelly", "domain": "finance", "year": 1956, "authors": [{"name": "J. Kelly"}]},
]


def _stub_retrieve(query, k, conn):
    return _CANDS


def _stub_complete(messages, **kw):
    if '"lane"' in messages[-1]["content"]:
        return '{"lane":"C","operator":"mechanism","confidence":0.7}'
    return ('{"grounded":[{"text":"kelly","work_id":"W1"}],'
            '"ungrounded":[{"text":"an analogy","kind":"analogy"}],"trailing_question":"why?"}')


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_run_turn_persists_all_four_stages():
    c = _fresh()
    out = run_turn(c, query="why do bubbles pop", mode="joe",
                   deps=Deps(retrieve=_stub_retrieve, complete=_stub_complete))
    assert out["trace_id"]
    stages = trace.get_trace(c, out["trace_id"])
    # Task 6: extract span is recorded at JOIN (after synthesize); lane C always enters the bridge stage.
    # Phase 5: condense now runs first, resolving (or passing through) the query before gate.
    assert [s["stage"] for s in stages] == [
        "condense", "gate", "retrieve", "synthesize", "extract", "bridge", "kg_write"]
    assert all(s["latency_ms"] >= 0.0 for s in stages)
    assert stages[1]["output"]["lane"] == "C"            # stage output reconstructable
    assert stages[4]["output"]["skipped"] is True         # extract: no deps.extract wired → skipped
    assert stages[2]["output"]["n_candidates"] == 1       # retrieve
    # the assistant message row is linked to the trace (regenerate-in-other-mode seam)
    row = c.execute("SELECT trace_id FROM message WHERE role='assistant'").fetchone()
    assert row["trace_id"] == out["trace_id"]


def test_stream_turn_emits_trace_id_and_persists_stages():
    import json

    from app.stream import stream_turn
    c = _fresh()
    events = []
    for line in stream_turn(c, query="q", mode="joe", provider="ollama", model="m",
                            deps=Deps(retrieve=_stub_retrieve, complete=_stub_complete)):
        events.append(json.loads(line.removeprefix("data: ")))
    done = [e for e in events if e["event"] == "done"][0]
    tid = done["payload"]["trace_id"]
    assert tid
    stages = [s["stage"] for s in trace.get_trace(c, tid)]
    assert stages == ["condense", "gate", "retrieve", "synthesize", "extract", "bridge", "kg_write"]
