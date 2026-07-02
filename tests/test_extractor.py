"""B1 extractor: normalization to the closed set, gap logging, honest confidence, loud failure."""
import json

import pytest

from app import db, extractor, schemalib


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


_GOOD_REPLY = json.dumps({
    "schema_tag": "Tragedy of the Commons",
    "skeleton": [
        {"relation": "drains", "args": ["individual use", "shared pasture"]},
        {"relation": "AMPLIFIES", "args": ["others' grazing", "own incentive"]},
        {"relation": "frobnicates", "args": ["depletion", "collapse"]},
    ],
    "role_bindings": {"resource": "pasture", "consumers": "herders"},
    "operator": "mechanism",
    "goal": "explain",
    "confidence": {"schema_tag": 0.9, "skeleton": 0.8, "role_bindings": 0.7,
                   "operator": 0.95, "goal": 1.4},
})


def test_extract_normalizes_and_logs_gaps():
    c = _fresh()
    out = extractor.extract("why do shared pastures collapse?", lambda m, **kw: _GOOD_REPLY, conn=c)
    assert out["schema_tag"] == "tragedy-of-commons"                 # alias normalized
    rels = [s["relation"] for s in out["skeleton"]]
    assert rels == ["DEPLETES", "AMPLIFIES", "OTHER_RELATION"]       # synonym + passthrough + unknown
    assert out["role_bindings"]["resource"] == "pasture"
    assert out["operator"] == "mechanism" and out["goal"] == "explain"
    assert out["confidence"]["goal"] == 1.0                          # clamped
    assert out["schema_lib_version"] == schemalib.SCHEMA_LIB_VERSION
    gaps = schemalib.gap_report(c)
    assert ("relation", "frobnicates") in {(g["kind"], g["raw"]) for g in gaps}


def test_unknown_schema_goes_to_other_and_logs():
    c = _fresh()
    reply = _GOOD_REPLY.replace("Tragedy of the Commons", "quantum-vibes")
    out = extractor.extract("q", lambda m, **kw: reply, conn=c)
    assert out["schema_tag"] == "other"
    assert ("schema", "quantum-vibes") in {(g["kind"], g["raw"]) for g in schemalib.gap_report(c)}


def test_missing_confidence_is_zero_never_fabricated():
    reply = json.dumps({"schema_tag": "cascade", "skeleton": [], "role_bindings": {},
                        "operator": "cause", "goal": "explain"})
    out = extractor.extract("q", lambda m, **kw: reply)
    assert out["confidence"] == {"schema_tag": 0.0, "skeleton": 0.0, "role_bindings": 0.0,
                                 "operator": 0.0, "goal": 0.0}


def test_garbage_reply_raises_loudly():
    with pytest.raises(ValueError):
        extractor.extract("q", lambda m, **kw: "I cannot help with that.")


def test_prompt_carries_library_and_vocabulary():
    seen = {}

    def spy(messages, **kw):
        seen["prompt"] = messages[-1]["content"]
        return _GOOD_REPLY

    extractor.extract("why do markets crash?", spy)
    p = seen["prompt"]
    assert "why do markets crash?" in p
    for tag in schemalib.SCHEMAS:
        assert tag in p
    for pred in schemalib.PREDICATES:
        if pred != "OTHER_RELATION":
            assert pred in p
    assert "general enough to cross domains" in p                    # abstraction control present


def test_malformed_skeleton_shapes_raise_valueerror():
    bad_list = json.dumps({"schema_tag": "cascade", "skeleton": ["CAUSES"],
                           "role_bindings": {}, "operator": "cause", "goal": "explain"})
    with pytest.raises(ValueError):
        extractor.extract("q", lambda m, **kw: bad_list)
    bad_type = json.dumps({"schema_tag": "cascade", "skeleton": {"relation": "CAUSES"},
                           "role_bindings": {}, "operator": "cause", "goal": "explain"})
    with pytest.raises(ValueError):
        extractor.extract("q", lambda m, **kw: bad_type)
    bad_args = json.dumps({"schema_tag": "cascade",
                           "skeleton": [{"relation": "CAUSES", "args": "roleA, roleB"}],
                           "role_bindings": {}, "operator": "cause", "goal": "explain"})
    with pytest.raises(ValueError):
        extractor.extract("q", lambda m, **kw: bad_args)
