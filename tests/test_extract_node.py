"""B1 wiring: extractor in the loop — precedence, disagreement log, clarify seam, loud-but-contained failure."""
from app import db
from app.pipeline import Deps, run_turn

_CANDS = [{"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
           "url": "u", "domain": "finance", "year": 2000, "authors": []}]


def _stub_complete(messages, **kw):
    if '"lane"' in messages[-1]["content"]:
        return '{"lane":"C","operator":"cause","confidence":0.9}'
    return ('{"grounded":[{"text":"t","work_id":"W1"}],'
            '"ungrounded":[{"text":"a","kind":"analogy"}],"trailing_question":"q?"}')


def _ext(operator="mechanism", conf_op=0.9, conf_goal=0.9):
    return {"schema_tag": "cascade",
            "skeleton": [{"relation": "CAUSES", "args": ["a", "b"]}],
            "role_bindings": {"a": "x"}, "operator": operator, "goal": "explain",
            "confidence": {"schema_tag": .9, "skeleton": .9, "role_bindings": .9,
                           "operator": conf_op, "goal": conf_goal},
            "schema_lib_version": "1"}


def _deps(extract):
    # thread_conn=lambda: None — the extract worker runs on its own conn; tests keep it a no-op.
    return Deps(retrieve=lambda q, k, c: _CANDS, complete=_stub_complete, extract=extract,
                thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_extractor_operator_overrides_gate_and_logs_disagreement():
    c = _fresh()
    out = run_turn(c, query="why do crashes cascade", deps=_deps(lambda t, cn, u: _ext("mechanism")))
    assert out["operator"] == "mechanism"                    # extractor (gate said "cause")
    assert out["extraction"]["schema_tag"] == "cascade"
    row = c.execute("SELECT gate_op, extractor_op, query_id FROM operator_disagreement_log").fetchone()
    assert row["gate_op"] == "cause" and row["extractor_op"] == "mechanism"
    assert row["query_id"] == c.execute("SELECT id FROM query_log").fetchone()["id"]


def test_agreement_logs_nothing():
    c = _fresh()
    run_turn(c, query="q", deps=_deps(lambda t, cn, u: _ext("cause")))
    assert c.execute("SELECT COUNT(*) n FROM operator_disagreement_log").fetchone()["n"] == 0


def test_extraction_failure_is_contained_and_surfaced():
    c = _fresh()

    def boom(t, cn, u):
        raise ValueError("garbage reply")

    out = run_turn(c, query="q", deps=_deps(boom))
    assert out["extraction"] is None
    assert out["operator"] == "cause"                        # falls back to the gate's operator
    assert out["grounded"]                                    # the turn still completed
    tr = c.execute("SELECT output_json FROM trace WHERE stage='extract'").fetchone()
    assert "garbage reply" in tr["output_json"]              # surfaced in the trace, not swallowed


def test_low_confidence_offers_clarify_chips():
    c = _fresh()
    out = run_turn(c, query="q", deps=_deps(lambda t, cn, u: _ext(conf_op=0.3)))
    assert out["clarify"] is not None
    assert "mechanism" in out["clarify"]["operator_options"]
    confident = run_turn(c, query="q2", deps=_deps(lambda t, cn, u: _ext()))
    assert confident["clarify"] is None


def test_user_operator_override_beats_both_and_logs_nothing():
    c = _fresh()
    out = run_turn(c, query="q", operator="compare", deps=_deps(lambda t, cn, u: _ext("mechanism")))
    assert out["operator"] == "compare"
    assert c.execute("SELECT COUNT(*) n FROM operator_disagreement_log").fetchone()["n"] == 0


def test_trace_records_extract_after_synthesize_at_join():
    # Task 6: extraction runs OFF the critical path and its trace row is recorded at JOIN, after
    # synthesize — that ordering IS the two-phase guarantee (grounded never waits on the 27b extract).
    from app import trace as trace_mod
    c = _fresh()
    out = run_turn(c, query="q", deps=_deps(lambda t, cn, u: _ext("cause")))
    stages = [s["stage"] for s in trace_mod.get_trace(c, out["trace_id"])]
    assert stages == ["condense", "gate", "retrieve", "synthesize", "extract", "bridge", "kg_write"]
