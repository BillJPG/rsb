"""B6: sub-threshold gate confidence lands in Lane B (fail-safe); classify returns its query_log id."""
from app import db, gate
from app.config import settings


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def _reply(lane, conf):
    return lambda m, **kw: f'{{"lane":"{lane}","operator":"mechanism","confidence":{conf}}}'


def test_low_confidence_defaults_to_lane_b():
    c = _fresh()
    out = gate.classify(c, "q", _reply("C", 0.4))
    assert out["lane"] == "B"                      # spec B6: < threshold → B, even if model said C
    assert out["confidence"] == 0.4


def test_confident_lane_passes_through():
    c = _fresh()
    assert gate.classify(c, "q", _reply("C", 0.9))["lane"] == "C"
    assert gate.classify(c, "q", _reply("A", 0.95))["lane"] == "A"


def test_gate_exception_falls_back_to_lane_b():
    def boom(m, **kw):
        raise RuntimeError("llm down")
    c = _fresh()
    out = gate.classify(c, "q", boom)
    assert out["lane"] == "B" and out["confidence"] == 0.0   # fail-safe both directions


def test_classify_returns_query_id_of_logged_row():
    c = _fresh()
    out = gate.classify(c, "the query", _reply("C", 0.9))
    row = c.execute("SELECT id, lane FROM query_log WHERE query='the query'").fetchone()
    assert out["query_id"] == row["id"] and row["lane"] == "C"


def test_threshold_is_configurable():
    assert settings.gate_conf_threshold == 0.6
    assert settings.clarify_conf_threshold == 0.5
