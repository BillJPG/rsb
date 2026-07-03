"""Task 7: regenerate-in-other-mode via trace — synthesis-only re-run, NO re-retrieval/re-extraction.

AC (brief §Interfaces): `turn.regenerate` loads the assistant message -> trace_id, reads the cached
`retrieve` span candidates + `extract` span extraction from `trace.get_trace`, and re-runs ONLY the
grounded pass + bridge pass + persistence. `deps.retrieve`/`deps.extract` must NEVER be called — the
poisoned-stub tests below assert this structurally (a call raises, so a passing test proves it never
fired), not just by inspecting output.
"""
import json

import pytest

from app import db, turn
from app.pipeline import Deps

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
                           "trailing_question": "where is your reef?",
                           "related_followups": ["a", "b", "c"]})
    return "Grounded prose about collapse [1]."


def _deps():
    return Deps(retrieve=lambda q, k, c: list(_BASE), complete=_complete,
               extract=lambda t, c, u: dict(_EXT), thread_conn=lambda: None)


def _boom(name):
    def _f(*a, **kw):
        raise AssertionError(f"must not be called: {name}")
    return _f


def _poisoned_deps():
    """Same complete/stream as a real run — retrieve/extract raise if regenerate ever touches them."""
    return Deps(retrieve=_boom("retrieve"), complete=_complete, extract=_boom("extract"),
               thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_regenerate_switches_mode_with_no_new_retrieval_or_extraction():
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="joe", deps=_deps())
    assert out["trailing_question"]                      # joe: code-forced fallback or model tq

    result = turn.regenerate(conn, message_id=out["message_id"], mode="john",
                             deps=_poisoned_deps())

    # john never ends on a question — the code-forced termination flip proves the bridge pass
    # actually re-ran under the NEW mode, not a stale copy of the joe result.
    assert result["trailing_question"] is None
    # same trace_id: this is a re-run WITHIN the original turn's trace, not a new turn.
    assert result["trace_id"] == out["trace_id"]
    # grounded citations preserved: the fresh grounded pass (same cached candidates + same stub
    # completion) reproduces the identical retained citation set — integrity validator still ran.
    assert result["citations"] == out["citations"]
    assert result["grounded"]

    rows = conn.execute(
        "SELECT id, mode, trace_id FROM message WHERE thread_id=? AND role='assistant' "
        "ORDER BY created_at", (out["thread_id"],),
    ).fetchall()
    assert len(rows) == 2
    assert rows[0]["id"] == out["message_id"] and rows[0]["mode"] == "joe"
    assert rows[1]["id"] == result["message_id"] and rows[1]["mode"] == "john"
    assert rows[1]["trace_id"] == out["trace_id"]


def test_regenerate_john_to_joe_forces_trailing_question():
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="john", deps=_deps())
    assert out["trailing_question"] is None

    result = turn.regenerate(conn, message_id=out["message_id"], mode="joe",
                             deps=_poisoned_deps())
    assert result["trailing_question"]                    # joe always ends on a question
    assert result["trace_id"] == out["trace_id"]


def test_regenerate_missing_message_raises_value_error():
    conn = _fresh()
    with pytest.raises(ValueError):
        turn.regenerate(conn, message_id="does-not-exist", mode="john", deps=_poisoned_deps())


def test_regenerate_poisoned_retrieve_would_fail_loudly_if_ever_called():
    # Sanity check on the poison itself: calling deps.retrieve/deps.extract directly really does
    # raise, so a passing test above is actually proof of "never called", not a vacuous stub.
    d = _poisoned_deps()
    with pytest.raises(AssertionError):
        d.retrieve("q", 8, None)
    with pytest.raises(AssertionError):
        d.extract("q", None, "local")
