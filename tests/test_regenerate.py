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


def _mk_complete(lane="C"):
    def _complete(messages, **kw):
        p = messages[-1]["content"]
        if '"lane"' in p:
            return json.dumps({"lane": lane, "operator": "mechanism", "confidence": 0.9})
        if '"near"' in p:
            return '{"near":["economics"],"far":["ecology"]}'
        if '"query"' in p and "NATIVE" in p:
            return '{"query":"why do reefs collapse abruptly?"}'
        if '"bridge_claim"' in p or "HYPOTHESIS" in p:
            return json.dumps({"bridge_claim": "communities are reefs", "ungrounded": [],
                               "trailing_question": "where is your reef?",
                               "related_followups": ["a", "b", "c"]})
        return "Grounded prose about collapse [1]."
    return _complete


_complete = _mk_complete("C")


def _deps(lane="C"):
    return Deps(retrieve=lambda q, k, c: list(_BASE), complete=_mk_complete(lane),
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


def _db_fresh():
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


def test_regenerate_defaults_to_original_rows_provider_and_model(monkeypatch):
    # Fix round 1 (Critical): with deps omitted (the real /chat/regenerate path), deps must be
    # built from the ORIGINAL row's provider/model — never the system default — because the new
    # message row stamps the original's provider/model as what produced it.
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="joe",
                   provider="anthropic", model="claude-x", deps=_deps())

    calls = []

    def spy(provider, model):
        calls.append((provider, model))
        return _poisoned_deps()

    monkeypatch.setattr(turn, "default_deps", spy)
    result = turn.regenerate(conn, message_id=out["message_id"], mode="john")
    assert calls == [("anthropic", "claude-x")]

    row = conn.execute("SELECT provider, model FROM message WHERE id=?",
                       (result["message_id"],)).fetchone()
    assert row["provider"] == "anthropic" and row["model"] == "claude-x"


def test_regenerate_lane_b_failed_rerun_drops_silently():
    # Fix round 1 (Important #2a): lane B is a garnish — a failing bridge RE-run drops silently,
    # exactly like run()'s note_on_fail gate (only C and opted-in A get the honest note).
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="joe", deps=_deps(lane="B"))
    assert out["bridge"] is not None                     # original lane-B bridge cleared the gate

    def bridge_down(messages, **kw):
        if "HYPOTHESIS" in messages[-1]["content"]:
            raise RuntimeError("bridge model down")
        return "Grounded prose about collapse [1]."

    deps = Deps(retrieve=_boom("retrieve"), complete=bridge_down, extract=_boom("extract"),
               thread_conn=lambda: None)
    result = turn.regenerate(conn, message_id=out["message_id"], mode="joe", deps=deps)
    assert result["bridge"] is None
    assert result["bridge_note"] is None                 # silent drop — never a note on lane B


def test_regenerate_lane_c_failed_original_attempt_keeps_honest_note():
    # Fix round 1 (Important #2b): lane C originals whose bridge attempt FAILED (error → nothing
    # reusable cached) regenerate with the same honest incomplete note run() gave them.
    conn = _fresh()

    def router_down(messages, **kw):
        p = messages[-1]["content"]
        if '"lane"' in p:
            return '{"lane":"C","operator":"mechanism","confidence":0.9}'
        if '"near"' in p:
            raise RuntimeError("router down")
        return "Grounded prose [1]."

    deps = Deps(retrieve=lambda q, k, c: list(_BASE), complete=router_down,
               extract=lambda t, c, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(conn, query="why do reefs collapse", mode="joe", deps=deps)
    assert "didn't complete" in out["bridge_note"]

    result = turn.regenerate(conn, message_id=out["message_id"], mode="john",
                             deps=_poisoned_deps())
    assert result["bridge"] is None
    assert "didn't complete" in result["bridge_note"]


def test_regenerate_persists_bridge_followups_bridge_note_on_its_own_row():
    # Lane B: the original bridge clears the systematicity gate (bridge_json present); a re-run
    # whose bridge model is down drops silently (lane B garnish — no note). Distinct outcomes on
    # the two rows prove each is stamped from its OWN Phase B result, not copied from the other.
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="joe", deps=_deps(lane="B"))
    assert out["bridge"] is not None

    def bridge_down(messages, **kw):
        if "HYPOTHESIS" in messages[-1]["content"]:
            raise RuntimeError("bridge model down")
        return "Grounded prose about collapse [1]."

    deps = Deps(retrieve=_boom("retrieve"), complete=bridge_down, extract=_boom("extract"),
               thread_conn=lambda: None)
    result = turn.regenerate(conn, message_id=out["message_id"], mode="joe", deps=deps)
    assert result["bridge"] is None

    rows = conn.execute(
        "SELECT id, bridge_json, followups_json, bridge_note FROM message "
        "WHERE thread_id=? AND role='assistant' ORDER BY created_at",
        (out["thread_id"],),
    ).fetchall()
    assert len(rows) == 2
    orig, regen = rows[0], rows[1]
    assert orig["id"] == out["message_id"]
    assert regen["id"] == result["message_id"]

    orig_bridge = json.loads(orig["bridge_json"])
    assert orig_bridge == out["bridge"]
    assert "pair_hash" in orig_bridge
    assert json.loads(orig["followups_json"]) == out["related_followups"]

    assert regen["bridge_json"] is None                  # own outcome: failed re-run, not a stale copy
    assert regen["bridge_note"] is None                  # lane B garnish — silent drop, no note
    assert json.loads(regen["followups_json"]) == result["related_followups"]


def test_regenerate_opted_in_lane_a_does_not_reoffer_analogy():
    # Fix round 1 (Important #3): an opted-in lane-A original already delivered its analogy —
    # regenerate must not re-offer the opt-in chip.
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", mode="joe", deps=_deps(lane="A"),
                   opt_in_analogy=True)
    assert out["bridge"] is not None and out["analogy_opt_in"] is False

    result = turn.regenerate(conn, message_id=out["message_id"], mode="john",
                             deps=_poisoned_deps())
    assert result["analogy_opt_in"] is False             # delivered once — don't re-offer
    assert result["bridge"] is not None                  # re-run reused the cached routing artifacts


def test_regenerate_uses_condensed_query_from_trace():
    """A turn whose original query was condensed must regenerate on the CONDENSED text (matching the
    cached candidates), not the raw follow-up from the user row."""
    from app.config import settings

    seen = {}

    def complete(messages, **kw):
        p = messages[-1]["content"]
        if "Rewrite the LAST question" in p:
            return "why do coral reefs collapse abruptly?"
        if '"lane"' in p:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        # grounded pass: record which query text reached synth (the QUERY: line)
        if "QUERY:" in p:
            seen["synth_q"] = p.split("QUERY:")[1].split("\n")[0].strip()
        return "Grounded prose [1]."

    c = _db_fresh()
    deps = Deps(retrieve=lambda q, k, cn: list(_BASE), complete=complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)
    first = turn.run(c, query="what is coral bleaching?", deps=deps)
    tid = first["thread_id"]
    second = turn.run(c, query="Where else might this show up?", thread_id=tid, deps=deps)

    seen.clear()
    turn.regenerate(c, message_id=second["message_id"], mode="john", deps=deps)
    assert seen["synth_q"] == "why do coral reefs collapse abruptly?"
