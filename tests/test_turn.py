"""Two-phase turn: grounded never waits on extract/bridge; honest bridge_note; §5 event order."""
import json
import threading
import time

from app import db
from app.pipeline import Deps
from app import turn

_BASE = [{"source": "openalex", "work_id": "W1", "title": "t", "snippet": "s", "url": "u",
          "domain": "finance", "year": 2000, "authors": [], "conditioning": "base"}]
_EXT = {"schema_tag": "tipping-point",
        "skeleton": [{"relation": "AMPLIFIES", "args": ["a", "b"]},
                     {"relation": "THRESHOLD_TRIGGERS", "args": ["b", "c"]}],
        "role_bindings": {}, "operator": "mechanism", "goal": "explain",
        "confidence": {k: 0.9 for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
        "schema_lib_version": "1"}


def _complete(messages, **kw):
    p = messages[-1]["content"]
    if '"lane"' in p:
        return '{"lane":"C","operator":"mechanism","confidence":0.9}'
    if '"near"' in p:
        return '{"near":["economics"],"far":["ecology"]}'
    if '"query"' in p and "NATIVE" in p:
        return '{"query":"why do reefs collapse abruptly?"}'
    if '"bridge_claim"' in p or "HYPOTHESIS" in p:
        return json.dumps({"bridge_claim": "communities are reefs", "ungrounded": [],
                           "trailing_question": "where is your reef?", "related_followups": ["a", "b", "c"]})
    return "Grounded prose about collapse [1]."


def _deps(extract=None, slow_extract_s=0.0):
    def ext(text, conn, user_id):
        time.sleep(slow_extract_s)
        return dict(_EXT) if extract is None else extract(text, conn, user_id)
    return Deps(retrieve=lambda q, k, c: list(_BASE), complete=_complete,
                extract=ext, thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_grounded_does_not_wait_for_slow_extract():
    events = []
    out = turn.run(_fresh(), query="why collapse", deps=_deps(slow_extract_s=1.5),
                   emit=events.append)
    names = [e["event"] for e in events]
    grounded_i = names.index("grounded")
    ts = {e["event"]: i for i, e in enumerate(events)}
    assert "bridge" in names or "bridge_note" in names
    assert grounded_i < names.index("bridge" if "bridge" in names else "bridge_note")
    assert out["grounded"] and out["citations"][0]["n"] == 1


def test_event_order_contract():
    events = []
    turn.run(_fresh(), query="why collapse", deps=_deps(), emit=events.append)
    names = [e["event"] for e in events]
    core = [n for n in names if n in ("sources", "grounded", "termination", "followups", "done")]
    assert core == ["sources", "grounded", "termination", "followups", "done"]


def test_bridge_failure_yields_honest_note_and_grounded_survives():
    def complete(messages, **kw):
        p = messages[-1]["content"]
        if '"lane"' in p:
            return '{"lane":"C","operator":"mechanism","confidence":0.9}'
        if '"near"' in p:
            raise RuntimeError("router down")
        return "Grounded prose [1]."

    deps = Deps(retrieve=lambda q, k, c: list(_BASE), complete=complete,
                extract=lambda t, c, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(_fresh(), query="why", deps=deps)
    assert out["grounded"]                                          # phase A undamaged
    assert out["bridge"] is None and "didn't complete" in out["bridge_note"]


def test_lane_a_default_has_no_bridge_stage():
    def complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        return "Plain answer [1]."

    c = _fresh()
    deps = Deps(retrieve=lambda q, k, cn: list(_BASE), complete=complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(c, query="what is X", deps=deps)
    assert out["bridge"] is None and out["analogy_opt_in"] is True
    from app import trace as trace_mod
    stages = [s["stage"] for s in trace_mod.get_trace(c, out["trace_id"])]
    assert "bridge" not in stages


def test_extract_worker_failure_contained():
    def boom(t, c, u):
        raise ValueError("garbage")

    out = turn.run(_fresh(), query="why", deps=_deps(extract=boom))
    assert out["extraction"] is None and out["grounded"]            # turn survives, surfaced in trace
