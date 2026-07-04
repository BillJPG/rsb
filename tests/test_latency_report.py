"""§8 latency report — offline: seeded trace+message rows, report math checked by hand.

Trace-to-lane join: `message` rows (role='assistant') carry trace_id+lane (app/turn.py). Stage
latencies come from the `trace` table (app/trace.py). See scripts/latency_report.py's module
docstring for the first-token/grounded/bridge proxy formulas this test pins down.
"""
import pathlib
import sys
import uuid
from datetime import datetime, timezone

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import latency_report as lr  # noqa: E402

from app import db, trace  # noqa: E402


@pytest.fixture()
def conn():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _seed_turn(conn, trace_id: str, lane: str, stages: dict, *, thread_id: str = "t1",
               mode: str = "joe") -> None:
    """One turn: a trace row per stage (app.trace.record, real code) + the assistant message row
    that carries trace_id+lane (the join key `latency_report` reads, per app/turn.py)."""
    conn.execute(
        "INSERT OR IGNORE INTO thread(id,title,mode,created_at) VALUES(?,?,?,?)",
        (thread_id, "seed", mode, _now()),
    )
    for stage, ms in stages.items():
        trace.record(conn, trace_id, stage, latency_ms=ms)
    conn.execute(
        "INSERT INTO message(id,thread_id,role,trace_id,lane,mode,created_at) "
        "VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), thread_id, "assistant", trace_id, lane, mode, _now()),
    )
    conn.commit()


# ---- derive_metrics: the proxy formulas, in isolation --------------------------------------------

def test_derive_metrics_lane_a_no_bridge():
    turn = {"trace_id": "tA", "lane": "A",
            "stages": {"gate": 100.0, "retrieve": 400.0, "synthesize": 800.0, "extract": 200.0}}
    m = lr.derive_metrics(turn)
    assert m["first_token_ms"] == 500.0          # gate + retrieve
    assert m["grounded_ms"] == 1300.0            # + synthesize
    assert m["join_wait_ms"] == 0.0              # extract(200) finished well before synth+retrieve(1200)
    assert m["bridge_complete_ms"] is None       # no bridge stage recorded -> not attempted


def test_derive_metrics_join_wait_when_extraction_outruns_grounded_pass():
    # extract (40000ms) still running when grounded pass (retrieve+synth = 7000ms) finishes.
    turn = {"trace_id": "tC", "lane": "C",
            "stages": {"gate": 200.0, "retrieve": 3000.0, "synthesize": 4000.0,
                       "extract": 40000.0, "bridge": 5000.0}}
    m = lr.derive_metrics(turn)
    assert m["grounded_ms"] == 7200.0
    assert m["join_wait_ms"] == 33000.0          # 40000 - (3000+4000)
    assert m["bridge_complete_ms"] == 45200.0    # grounded + join_wait + bridge


# ---- load_turns: the trace_id/lane join, deduplicated -------------------------------------------

def test_load_turns_dedupes_regenerated_message_on_same_trace(conn):
    # turn.regenerate() (Task 7) inserts a SECOND assistant message on the SAME trace_id (no new
    # trace spans) — the report must count that turn's pipeline cost once, not twice.
    _seed_turn(conn, "dup1", "B", {"gate": 50.0, "retrieve": 100.0, "synthesize": 200.0}, mode="joe")
    conn.execute(
        "INSERT INTO message(id,thread_id,role,trace_id,lane,mode,created_at) VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), "t1", "assistant", "dup1", "B", "john", _now()),
    )
    conn.commit()
    turns = lr.load_turns(conn)
    assert len(turns) == 1
    assert turns[0]["trace_id"] == "dup1"


def test_load_turns_ignores_user_rows_and_rows_without_trace(conn):
    _seed_turn(conn, "t2", "A", {"gate": 10.0, "retrieve": 20.0, "synthesize": 30.0})
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,created_at) VALUES(?,?,?,?,?)",
        (str(uuid.uuid4()), "t1", "user", "a query", _now()),
    )
    conn.commit()
    turns = lr.load_turns(conn)
    assert [t["trace_id"] for t in turns] == ["t2"]


# ---- aggregate + budgets + breach detection ------------------------------------------------------

def test_aggregate_p50_p95_matches_nearest_rank(conn):
    # Two lane-B turns, deliberately different, to pin p50 vs p95 (nearest-rank, same algorithm as
    # app/trace.py's stage_latencies — sorted ascending, p50 picks the smaller of 2, p95 the larger).
    _seed_turn(conn, "b1", "B", {"gate": 100.0, "retrieve": 200.0, "synthesize": 300.0})
    _seed_turn(conn, "b2", "B", {"gate": 900.0, "retrieve": 200.0, "synthesize": 300.0})
    report = lr.build_report(conn)
    ft = report["per_lane"]["B"]["first_token_ms"]
    assert ft["n"] == 2
    assert ft["p50"] == 300.0     # min(100+200, 900+200) = 300
    assert ft["p95"] == 1100.0    # max(...) = 1100


def test_budgets_table_matches_spec_verbatim():
    # §8 table, ms. A single source of truth the report and this test both read from the same
    # module constant — this pins the constant's VALUES against the spec, not against itself.
    assert lr.BUDGETS_S["A"] == {"first_token": 3, "grounded": 10, "bridge": None, "hard_timeout": 20}
    assert lr.BUDGETS_S["B"] == {"first_token": 5, "grounded": 20, "bridge": 30, "hard_timeout": 45}
    assert lr.BUDGETS_S["C"] == {"first_token": 10, "grounded": 25, "bridge": 35, "hard_timeout": 60}


def test_no_breach_when_within_budget(conn):
    _seed_turn(conn, "a1", "A", {"gate": 100.0, "retrieve": 400.0, "synthesize": 800.0,
                                 "extract": 200.0})
    report = lr.build_report(conn)
    assert report["breaches"] == []


def test_breach_detected_on_bridge_over_budget(conn):
    # Lane-C bridge_complete (45200ms) > budget (35000ms) — see the derive_metrics test above for
    # the same numbers computed in isolation.
    _seed_turn(conn, "c1", "C", {"gate": 200.0, "retrieve": 3000.0, "synthesize": 4000.0,
                                 "extract": 40000.0, "bridge": 5000.0})
    report = lr.build_report(conn)
    (breach,) = report["breaches"]
    assert breach["lane"] == "C"
    assert breach["metric"] == "bridge_complete_ms"
    assert breach["p95_ms"] == 45200.0
    assert breach["budget_ms"] == 35000.0


def test_lane_a_bridge_never_flagged_even_if_a_bridge_stage_exists():
    # §8 marks Lane A's bridge column n/a (opt-in only) — even a huge bridge span on a Lane-A turn
    # (opted-in analogy) must never breach a budget that doesn't exist.
    agg = {"A": {"bridge_complete_ms": {"p50": 999999.0, "p95": 999999.0, "n": 1}}}
    assert lr.check_breaches(agg) == []


# ---- CLI: --enforce exit code --------------------------------------------------------------------

def test_main_enforce_exits_1_on_breach(tmp_path, capsys):
    dbfile = tmp_path / "lat.db"
    c = db.connect(str(dbfile))
    db.init_db(c)
    _seed_turn(c, "c1", "C", {"gate": 200.0, "retrieve": 3000.0, "synthesize": 4000.0,
                             "extract": 40000.0, "bridge": 5000.0})
    c.close()
    rc = lr.main(["--db", str(dbfile), "--enforce"])
    assert rc == 1
    out = capsys.readouterr().out
    assert "BREACH" in out


def test_main_report_only_exits_0_even_on_breach_without_enforce(tmp_path):
    dbfile = tmp_path / "lat2.db"
    c = db.connect(str(dbfile))
    db.init_db(c)
    _seed_turn(c, "c1", "C", {"gate": 200.0, "retrieve": 3000.0, "synthesize": 4000.0,
                             "extract": 40000.0, "bridge": 5000.0})
    c.close()
    rc = lr.main(["--db", str(dbfile)])
    assert rc == 0


def test_main_exits_0_on_clean_data(tmp_path):
    dbfile = tmp_path / "lat3.db"
    c = db.connect(str(dbfile))
    db.init_db(c)
    _seed_turn(c, "a1", "A", {"gate": 100.0, "retrieve": 400.0, "synthesize": 800.0,
                             "extract": 200.0})
    c.close()
    rc = lr.main(["--db", str(dbfile), "--enforce"])
    assert rc == 0
