"""B6 lane behaviors (R4 seed): Lane A suppresses the bridge in CODE + offers opt-in; B/C run it.

Task 6 two-phase engine: analogies no longer come from a single synthesize call — they come from the
bridge PHASE (route → reframe → systematicity → bridge_pass), which only runs for lanes B/C or Lane A
with an explicit opt-in. The surviving, code-enforced lane contract tested here:
  * Lane A default: no bridge phase, analogy_opt_in=True, nothing analogical surfaced.
  * Lane A opt-in / B / C: bridge phase runs → the labeled analogy lands in `ungrounded`.
  * low-confidence C → B (B6 fail-safe) still bridges.
(The legacy Lane-A ungrounded whitelist — kind=='web' survives, other kinds dropped — belonged to the
now-deleted single-pass `synth.synthesize`; there is no ungrounded surface on a plain Lane A anymore.)
"""
from app import db
from app.pipeline import Deps, run_turn

_CANDS = [{"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
           "url": "u", "domain": "finance", "year": 2000, "authors": []}]
_EXT = {"schema_tag": "cascade", "skeleton": [{"relation": "CAUSES", "args": ["a", "b"]}],
        "role_bindings": {}, "operator": "lookup", "goal": "explain",
        "confidence": {k: 0.9 for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
        "schema_lib_version": "1"}


def _complete_for(lane, conf=0.95):
    def stub(messages, **kw):
        p = messages[-1]["content"]
        if '"lane"' in p:
            return f'{{"lane":"{lane}","operator":"lookup","confidence":{conf}}}'
        if '"near"' in p:                                    # router.route
            return '{"near":["economics"],"far":["ecology"]}'
        if '"query"' in p and "NATIVE" in p:                 # router.reframe
            return '{"query":"why do reef systems collapse?"}'
        if '"off_intent"' in p:                              # Fix-B — keep everything
            return '{"off_intent":[]}'
        if '"bridge_claim"' in p or "HYPOTHESIS" in p:       # bridge pass — a labeled analogy
            return ('{"bridge_claim":"a small account is like a small population",'
                    '"ungrounded":[{"text":"sneaky analogy","kind":"analogy"}],'
                    '"trailing_question":null,"related_followups":["a","b","c"]}')
        return "grounded prose [1]"                          # grounded pass
    return stub


def _deps(lane, conf=0.95):
    return Deps(retrieve=lambda q, k, c: _CANDS, complete=_complete_for(lane, conf),
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_lane_a_default_suppresses_bridge_and_offers_opt_in():
    out = run_turn(_fresh(), query="what is X", mode="john", deps=_deps("A"))
    assert out["lane"] == "A"
    assert out["bridge"] is None                        # no bridge phase on a plain Lane A lookup
    assert not any(u["kind"] == "analogy" for u in out["ungrounded"])
    assert out["analogy_opt_in"] is True


def test_lane_a_opt_in_runs_the_bridge():
    out = run_turn(_fresh(), query="what is X", mode="john", opt_in_analogy=True, deps=_deps("A"))
    assert any(u["kind"] == "analogy" for u in out["ungrounded"])
    assert out["analogy_opt_in"] is False


def test_lane_b_and_c_run_the_bridge():
    for lane in ("B", "C"):
        out = run_turn(_fresh(), query="how", mode="john", deps=_deps(lane))
        assert any(u["kind"] == "analogy" for u in out["ungrounded"])
        assert out["analogy_opt_in"] is False


def test_low_confidence_c_becomes_b_and_still_bridges():
    out = run_turn(_fresh(), query="why", mode="john", deps=_deps("C", conf=0.3))
    assert out["lane"] == "B"                            # B6 fail-safe
    assert any(u["kind"] == "analogy" for u in out["ungrounded"])


def test_goal_override_lands_in_extraction():
    """User's goal override chip answer wins over extraction (applied at the extract join)."""
    def stub_complete_with_extraction(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"B","operator":"lookup","confidence":0.95}'
        return ('{"grounded":[{"text":"t","work_id":"W1"}],'
                '"ungrounded":[{"text":"web fact","kind":"web"}],"trailing_question":null}')

    def stub_extract(text, conn, user_id):
        # Contract-conformant stub: extractor.extract() always returns the FULL dict
        # (skeleton is a list; schema_lib_version always present) or raises.
        return {
            "schema_tag": "test",
            "skeleton": [],
            "role_bindings": {},
            "operator": "lookup",
            "goal": "explain",  # extractor says explain
            "confidence": {"operator": 0.9, "goal": 0.9},
            "schema_lib_version": "1",
        }

    deps_with_extract = Deps(
        retrieve=lambda q, k, c: _CANDS,
        complete=stub_complete_with_extraction,
        extract=stub_extract,
        thread_conn=lambda: None,
    )

    out = run_turn(_fresh(), query="what is X", mode="john", goal="stabilize", deps=deps_with_extract)
    # After override, the extraction dict should show goal="stabilize"
    assert out["extraction"]["goal"] == "stabilize"
