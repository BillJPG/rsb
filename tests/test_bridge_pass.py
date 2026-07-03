"""B5 pass 2: bridge block labeled + pair_hash always present; Joe/John terminations; validator rules."""
import json
import sqlite3

from app import db, feedback, synth, validator

_EXT = {"schema_tag": "tipping-point",
        "skeleton": [{"relation": "AMPLIFIES", "args": ["a", "b"]},
                     {"relation": "THRESHOLD_TRIGGERS", "args": ["b", "c"]}],
        "role_bindings": {"resource": "attention"}, "operator": "mechanism", "goal": "explain",
        "confidence": {}, "schema_lib_version": "1"}
_BASE = [{"source": "openalex", "work_id": "W1", "title": "t", "snippet": "s", "url": "u",
          "domain": "finance", "year": 2000, "authors": [], "conditioning": "base"}]
_FRAME = [{"source": "openalex", "work_id": "W9", "title": "reef collapse", "snippet": "s", "url": "u",
           "domain": "Ecology", "year": 2001, "authors": [], "conditioning": "frame",
           "frame_domain": "ecology"}]


def _reply(**over):
    d = {"bridge_claim": "Your community is to attention what a reef is to nutrients — overdraw tips both.",
         "ungrounded": [{"text": "extra analogy", "kind": "analogy"}],
         "trailing_question": "Where is your reef's nutrient budget?",
         "related_followups": ["f1", "f2", "f3"]}
    d.update(over)
    return lambda m, **kw: json.dumps(d)


def test_bridge_block_labeled_with_pair_hash_and_endpoints():
    out = synth.bridge_pass("q", "joe", _EXT, "ecology", "why do reefs collapse?",
                            _BASE, _FRAME, _reply(), systematicity_score=0.8)
    b = out["bridge"]
    assert b["kind"] == "analogy" and b["far_domain"] == "ecology"
    assert b["endpoints"] == ["W1", "W9"]
    assert b["pair_hash"] == feedback.pair_hash("W1", "W9")       # B10 affordance wired at pull
    assert b["systematicity"] == 0.8


def test_joe_forces_trailing_question_as_primary_followup():
    out = synth.bridge_pass("q", "joe", _EXT, "ecology", "rq", _BASE, _FRAME,
                            _reply(trailing_question=None), systematicity_score=0.6)
    assert out["trailing_question"]                                # code-forced, model said null
    assert out["related_followups"][0] == out["trailing_question"]


def test_john_never_ends_on_question():
    out = synth.bridge_pass("q", "john", _EXT, "ecology", "rq", _BASE, _FRAME,
                            _reply(), systematicity_score=0.6)
    assert out["trailing_question"] is None
    assert len(out["related_followups"]) == 3


def test_bridge_failure_is_honest_none():
    out = synth.bridge_pass("q", "joe", _EXT, "ecology", "rq", _BASE, _FRAME,
                            lambda m, **kw: "no json", systematicity_score=0.6)
    assert out["bridge"] is None and out["ungrounded"] == []       # never fabricated


def test_bridge_claim_marker_violation_hits_audit_trail_when_conn_provided():
    """Task 6 fix round 1: bridge_pass's internal cleans carry the conn, so a stray [n] marker in a
    bridge claim is BOTH stripped from the surfaced text AND logged to citation_integrity_log."""
    c = db.connect(":memory:")
    db.init_db(c)
    out = synth.bridge_pass("q", "joe", _EXT, "ecology", "rq", _BASE, _FRAME,
                            _reply(bridge_claim="communities tip like reefs [2] do"),
                            systematicity_score=0.6, conn=c, user_id="u1")
    assert "[2]" not in out["bridge"]["claim"]                     # cleaned for the user…
    rows = [dict(r) for r in c.execute("SELECT kind,user_id FROM citation_integrity_log")]
    assert any(r["kind"] == "marker_in_ungrounded" for r in rows)  # …and on the audit trail
    assert all(r["user_id"] == "u1" for r in rows)


def test_missing_endpoint_keeps_bridge_labeled_with_pair_hash():
    out = synth.bridge_pass("q", "joe", _EXT, "ecology", "rq", [], _FRAME,
                            _reply(), systematicity_score=0.6)
    b = out["bridge"]
    assert "endpoints" not in b and b["pair_hash"]                 # chips optional, label+hash are not


def test_validator_ungrounded_rules():
    c = db.connect(":memory:")
    db.init_db(c)
    items = [{"text": "claim with sneaky [2] marker", "kind": "analogy"}, {"text": "no kind"}]
    cleaned = validator.clean_ungrounded(items, valid_ns={1, 2}, conn=c)
    assert "[2]" not in cleaned[0]["text"]
    assert cleaned[1]["kind"] == "analogy"
    kinds = {r["kind"] for r in c.execute("SELECT kind FROM citation_integrity_log")}
    assert kinds == {"marker_in_ungrounded", "missing_kind"}


# --- extra coverage folded in from Task 4's review (validator.py fixes) ---

def test_clean_ungrounded_dedupes_duplicate_marker_before_logging():
    """A marker repeated twice in the SAME item must log once, but strip both occurrences."""
    c = db.connect(":memory:")
    db.init_db(c)
    items = [{"text": "claim [2] repeated claim [2] again", "kind": "analogy"}]
    cleaned = validator.clean_ungrounded(items, valid_ns=set(), conn=c)
    assert "[2]" not in cleaned[0]["text"]
    rows = c.execute(
        "SELECT COUNT(*) AS n FROM citation_integrity_log WHERE kind='marker_in_ungrounded'"
    ).fetchone()
    assert rows["n"] == 1


def test_clean_ungrounded_survives_broken_log_conn():
    """A log-write failure must not unwind the already-completed text cleaning."""
    broken = sqlite3.connect(":memory:")  # no init_db — citation_integrity_log table doesn't exist
    items = [{"text": "claim [3] here", "kind": "analogy"}]
    cleaned = validator.clean_ungrounded(items, valid_ns=set(), conn=broken)
    assert "[3]" not in cleaned[0]["text"]
