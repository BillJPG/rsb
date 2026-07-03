"""B6 lane behaviors (R4 seed): Lane A suppresses analogies in CODE + offers opt-in; B/C keep them."""
from app import db
from app.pipeline import Deps, run_turn

_CANDS = [{"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
           "url": "u", "domain": "finance", "year": 2000, "authors": []}]


def _complete_for(lane, conf=0.95):
    def stub(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return f'{{"lane":"{lane}","operator":"lookup","confidence":{conf}}}'
        # model DISOBEYS a no-analogy instruction — code must still enforce Fix A
        return ('{"grounded":[{"text":"t","work_id":"W1"}],'
                '"ungrounded":[{"text":"sneaky analogy","kind":"analogy"},'
                '{"text":"a web fact","kind":"web"}],"trailing_question":null}')
    return stub


def _deps(lane, conf=0.95):
    return Deps(retrieve=lambda q, k, c: _CANDS, complete=_complete_for(lane, conf), extract=None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_lane_a_suppresses_analogy_in_code_and_offers_opt_in():
    out = run_turn(_fresh(), query="what is X", mode="john", deps=_deps("A"))
    assert out["lane"] == "A"
    kinds = {u["kind"] for u in out["ungrounded"]}
    assert "analogy" not in kinds                      # Fix A enforced in code, not prompt
    assert "web" in kinds                              # web-only facts still allowed
    assert out["analogy_opt_in"] is True


def test_lane_a_opt_in_restores_analogy():
    out = run_turn(_fresh(), query="what is X", mode="john", opt_in_analogy=True, deps=_deps("A"))
    assert {u["kind"] for u in out["ungrounded"]} == {"analogy", "web"}
    assert out["analogy_opt_in"] is False


def test_lane_b_and_c_keep_analogies():
    for lane in ("B", "C"):
        out = run_turn(_fresh(), query="how", mode="john", deps=_deps(lane))
        assert any(u["kind"] == "analogy" for u in out["ungrounded"])
        assert out["analogy_opt_in"] is False


def test_low_confidence_c_becomes_b_with_analogies():
    out = run_turn(_fresh(), query="why", mode="john", deps=_deps("C", conf=0.3))
    assert out["lane"] == "B"                          # B6 fail-safe
    assert any(u["kind"] == "analogy" for u in out["ungrounded"])


def test_lane_a_whitelist_blocks_non_web_kinds():
    """Fix A must be a whitelist (kind == "web" survives), not a blacklist on kind == "analogy" —
    a model that emits any other kind (e.g. "bridge") must not slip past and get relabeled
    "analogy" in the output."""
    def stub(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        return ('{"grounded":[{"text":"t","work_id":"W1"}],'
                '"ungrounded":[{"text":"sneaky","kind":"bridge"},'
                '{"text":"a web fact","kind":"web"}],"trailing_question":null}')

    deps = Deps(retrieve=lambda q, k, c: _CANDS, complete=stub, extract=None)
    out = run_turn(_fresh(), query="what is X", mode="john", deps=deps)
    assert out["lane"] == "A"
    kinds = {u["kind"] for u in out["ungrounded"]}
    assert "analogy" not in kinds                      # "bridge" must not be relabeled analogy
    assert kinds == {"web"}                             # only web survives


def test_goal_override_lands_in_extraction():
    """User's goal override chip answer wins over extraction."""
    # Setup: stub extractor returns goal="explain", but user provides goal="stabilize"
    def stub_complete_with_extraction(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return f'{{"lane":"B","operator":"lookup","confidence":0.95}}'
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
        extract=stub_extract
    )

    out = run_turn(_fresh(), query="what is X", mode="john", goal="stabilize", deps=deps_with_extract)
    # After override, the extraction dict should show goal="stabilize"
    assert out["extraction"]["goal"] == "stabilize"
