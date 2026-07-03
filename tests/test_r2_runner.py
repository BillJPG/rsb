"""R2 runner logic, offline: scoring math + error containment (a bad reply is a data point, not a crash)."""
import json

import httpx

from app import r2, r2_data


def _reply(tag, rels):
    return json.dumps({
        "schema_tag": tag,
        "skeleton": [{"relation": r, "args": ["a", "b"]} for r in rels],
        "role_bindings": {}, "operator": "mechanism", "goal": "explain",
        "confidence": {f: 0.9 for f in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
    })


def _scripted_complete():
    """Tier1 sides agree; tier2/3 sides differ; paraphrases all map to one tag."""
    def complete(messages, **kw):
        text = messages[-1]["content"]
        for a, b in r2_data.TRUE_PAIRS:
            if a in text or b in text:
                return _reply("cascade", ["CAUSES", "CASCADES_TO"])
        for i, (a, b) in enumerate(list(r2_data.RANDOM_NEGATIVES) + list(r2_data.HARD_NEGATIVES)):
            if a in text:
                return _reply("bottleneck", ["DEPLETES"])
            if b in text:
                return _reply("diffusion", ["DIFFUSES_THROUGH", "AMPLIFIES"])
        return _reply("tipping-point", ["AMPLIFIES", "THRESHOLD_TRIGGERS"])  # paraphrases
    return complete


def test_perfect_run_passes_all_tiers():
    rep = r2.run_suite(_scripted_complete())
    assert rep["tier1"]["pass_rate"] == 1.0
    assert rep["tier2"]["false_match_rate"] == 0.0
    assert rep["tier3"]["false_match_rate"] == 0.0
    assert rep["paraphrase"]["tag_agreement"] == 1.0
    assert rep["passed"] is True
    assert rep["thresholds"] == r2.THRESHOLDS


def test_extraction_error_is_contained_and_recorded():
    calls = {"n": 0}
    good = _scripted_complete()

    def flaky(messages, **kw):
        calls["n"] += 1
        if calls["n"] == 1:  # first tier1 extraction blows up
            return "no json here"
        return good(messages, **kw)

    rep = r2.run_suite(flaky)
    assert rep["tier1"]["pass_rate"] < 1.0                       # counted as a miss, honestly
    assert any("error" in f for f in rep["tier1"]["failures"])   # and surfaced, not swallowed
    assert rep["passed"] is (rep["tier1"]["pass_rate"] >= 0.80)


def test_transient_transport_error_is_retried_and_scores_normally():
    calls = {"n": 0}
    good = _scripted_complete()

    def flaky(messages, **kw):
        calls["n"] += 1
        if calls["n"] <= 2:  # first attempt + one retry time out; the 2nd retry (3rd attempt) lands
            raise httpx.ReadTimeout("t")
        return good(messages, **kw)

    rep = r2.run_suite(flaky)
    assert rep["tier1"]["pass_rate"] == 1.0    # transient timeout is infra noise, not a data point
    assert not rep["tier1"]["failures"]


def test_persistent_transport_error_is_contained_and_recorded():
    good = _scripted_complete()
    bad_text = r2_data.TRUE_PAIRS[0][0]  # this one side times out on all 3 attempts

    def flaky(messages, **kw):
        if bad_text in messages[-1]["content"]:  # every attempt for this side fails
            raise httpx.ReadTimeout("t")
        return good(messages, **kw)

    rep = r2.run_suite(flaky)  # must return a report, not raise
    assert rep["tier1"]["pass_rate"] < 1.0
    assert any("error" in f for f in rep["tier1"]["failures"])


def test_negative_tier_error_counts_against_gate_not_as_silent_pass():
    good = _scripted_complete()
    bad_text = r2_data.RANDOM_NEGATIVES[0][0]

    def flaky(messages, **kw):
        if bad_text in messages[-1]["content"]:  # a tier-2 side times out
            raise httpx.ReadTimeout("t")
        return good(messages, **kw)

    rep = r2.run_suite(flaky)
    assert rep["tier2"]["false_match_rate"] > 0.0                # an unverifiable pair makes the gate REDDER, never greener
    assert any("error" in f for f in rep["tier2"]["failures"])   # and is recorded, not swallowed


def test_paraphrase_other_majority_is_not_agreement():
    good = _scripted_complete()

    def complete(messages, **kw):
        text = messages[-1]["content"]
        for a, b in list(r2_data.TRUE_PAIRS) + list(r2_data.RANDOM_NEGATIVES) + list(r2_data.HARD_NEGATIVES):
            if a in text or b in text:
                return good(messages, **kw)
        return _reply("definitely-not-a-real-schema", ["CAUSES"])  # paraphrases → "other"

    rep = r2.run_suite(complete)
    assert rep["paraphrase"]["tag_agreement"] == 0.0   # consistent "other" is instability, not stability
    assert rep["passed"] is False
