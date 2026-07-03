"""B3: route near/far on structure (never text cosine); parallel reframes; systematicity math; far-quota."""
import json

import pytest

from app import router

_EXT = {"schema_tag": "tipping-point",
        "skeleton": [{"relation": "AMPLIFIES", "args": ["use", "growth"]},
                     {"relation": "DEPLETES", "args": ["growth", "capacity"]},
                     {"relation": "THRESHOLD_TRIGGERS", "args": ["depletion", "collapse"]}],
        "role_bindings": {"resource": "community attention"},
        "operator": "mechanism", "goal": "explain",
        "confidence": {}, "schema_lib_version": "1"}


def test_route_splits_near_far_and_filters_unknown_domains():
    def complete(messages, **kw):
        p = messages[-1]["content"]
        assert "tipping-point" in p and "AMPLIFIES" in p          # routes on STRUCTURE
        return json.dumps({"near": ["economics", "made-up-domain"], "far": ["ecology", "epidemiology"]})

    out = router.route(_EXT, "finance", complete)
    assert out["near"] == ["economics"]                            # unknown filtered
    assert out["far"] == ["ecology", "epidemiology"]


def test_route_far_quota_promotes_when_far_empty():
    def complete(messages, **kw):
        return json.dumps({"near": ["economics", "ecology"], "far": []})

    out = router.route(_EXT, "finance", complete)
    assert len(out["far"]) >= 1                                    # quota: promoted from near tail
    assert out["far"][0] != "finance"


def test_route_honest_empty_on_garbage(caplog):
    with caplog.at_level("WARNING", logger="rsb.router"):
        out = router.route(_EXT, "finance", lambda m, **kw: "not json at all")
    assert out == {"near": [], "far": []}                          # honest no-route, logged
    assert caplog.text


def test_reframe_parallel_partial_failure():
    def complete(messages, **kw):
        p = messages[-1]["content"]
        if "ecology" in p:
            return json.dumps({"query": "Why do overgrazed reef systems collapse abruptly?"})
        raise RuntimeError("boom")

    out = router.reframe("why do fast-growing communities collapse?", _EXT,
                         ["ecology", "epidemiology"], complete)
    assert out == [{"domain": "ecology", "query": "Why do overgrazed reef systems collapse abruptly?"}]


def test_systematicity_math():
    src = _EXT["skeleton"]                                          # 2 bigrams, 0 isolated
    same = list(src)
    assert router.systematicity(src, same) == 1.0
    half = src[:2]                                                  # shares AMPLIFIES>DEPLETES only
    assert 0.0 < router.systematicity(src, half) < 1.0
    assert router.systematicity(src, []) == 0.0
    assert router.systematicity([], same) == 0.0
    other = [{"relation": "OTHER_RELATION", "args": []}]
    assert router.systematicity(src, other) == 0.0                  # OTHER contributes nothing


def test_systematicity_unknown_middle_breaks_chain():
    src = [{"relation": "AMPLIFIES", "args": []}, {"relation": "OTHER_RELATION", "args": []},
           {"relation": "DEPLETES", "args": []}]
    tgt = [{"relation": "AMPLIFIES", "args": []}, {"relation": "DEPLETES", "args": []}]
    s = router.systematicity(src, tgt)
    assert s < 1.0            # a broken chain is not a perfect match
    assert s > 0.0            # but the isolated known relations still count at half weight
    # exact: 2 isolated matches at 0.5 over (0.5*2 isolated + 0.5 broken-adjacency penalty) = 2/3
    assert s == pytest.approx(2 / 3)
