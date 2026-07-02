"""B11 tracing: a run is reconstructable stage-by-stage; p50/p95 per stage from one query."""
import pytest

from app import db, trace


@pytest.fixture()
def conn():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_record_and_get_trace_roundtrip(conn):
    tid = trace.new_trace_id()
    trace.record(conn, tid, "gate", input_digest=trace.digest("q"),
                 output={"lane": "C"}, model="ollama:qwen3.5:9b", latency_ms=12.5)
    trace.record(conn, tid, "retrieve", output={"n": 3}, latency_ms=80.0)
    stages = trace.get_trace(conn, tid)
    assert [s["stage"] for s in stages] == ["gate", "retrieve"]  # execution order
    assert stages[0]["output"] == {"lane": "C"}                  # JSON round-trips
    assert stages[0]["model"] == "ollama:qwen3.5:9b"
    assert stages[0]["tokens_in"] is None                        # never fabricated
    assert stages[1]["latency_ms"] == 80.0
    assert trace.get_trace(conn, "no-such-id") == []


def test_span_measures_latency_and_stores_output(conn):
    tid = trace.new_trace_id()
    with trace.span(conn, tid, "synthesize", user_id="u1", inp={"q": "why"}) as box:
        box["output"] = {"grounded": 2}
    (s,) = trace.get_trace(conn, tid)
    assert s["stage"] == "synthesize"
    assert s["output"] == {"grounded": 2}
    assert s["latency_ms"] >= 0.0
    assert s["input_digest"] == trace.digest({"q": "why"})
    assert conn.execute("SELECT user_id FROM trace").fetchone()["user_id"] == "u1"


def test_span_records_even_when_body_raises(conn):
    tid = trace.new_trace_id()
    with pytest.raises(ValueError):
        with trace.span(conn, tid, "gate"):
            raise ValueError("boom")
    (s,) = trace.get_trace(conn, tid)  # log-and-surface: the failed stage still leaves a trace
    assert s["stage"] == "gate" and s["output"] is None


def test_stage_latencies_p50_p95(conn):
    tid = trace.new_trace_id()
    for ms in [10.0, 20.0, 30.0, 40.0, 100.0]:
        trace.record(conn, tid, "retrieve", latency_ms=ms)
    trace.record(conn, tid, "gate", latency_ms=5.0)
    lat = trace.stage_latencies(conn)
    assert lat["retrieve"]["n"] == 5
    assert lat["retrieve"]["p50"] == 30.0
    assert lat["retrieve"]["p95"] == 100.0
    assert lat["gate"]["n"] == 1 and lat["gate"]["p50"] == 5.0
