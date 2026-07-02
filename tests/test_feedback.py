"""B10 AC: feedback writes a row; rates queryable grouped by surfaced_in and mode."""
import sqlite3

import pytest

from app import db, feedback


@pytest.fixture()
def conn():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_pair_hash_is_order_independent_and_stable():
    assert feedback.pair_hash("W1", "W2") == feedback.pair_hash("W2", "W1")
    assert feedback.pair_hash("W1", "W2") != feedback.pair_hash("W1", "W3")


def test_add_writes_a_row(conn):
    fid = feedback.add(conn, pair_hash=feedback.pair_hash("W1", "W2"),
                       surfaced_in="laneC", mode="joe", surprising=True, useful=True)
    row = conn.execute("SELECT * FROM bridge_feedback WHERE id=?", (fid,)).fetchone()
    assert row["surfaced_in"] == "laneC" and row["mode"] == "joe"
    assert row["surprising"] == 1 and row["useful"] == 1 and row["dismissed"] == 0
    assert row["user_id"] == "local" and row["ts"]


def test_bad_surfaced_in_is_rejected(conn):
    with pytest.raises(sqlite3.IntegrityError):
        feedback.add(conn, pair_hash="x", surfaced_in="banner_ad")


def test_rates_grouped_by_surfaced_in_and_mode(conn):
    ph = feedback.pair_hash("W1", "W2")
    feedback.add(conn, pair_hash=ph, surfaced_in="laneC", mode="joe", surprising=True, useful=True)
    feedback.add(conn, pair_hash=ph, surfaced_in="laneC", mode="joe", surprising=True, useful=False)
    feedback.add(conn, pair_hash=ph, surfaced_in="laneB", mode="john", dismissed=True)
    rates = {(r["surfaced_in"], r["mode"]): r for r in feedback.rates(conn)}
    c = rates[("laneC", "joe")]
    assert c["n"] == 2
    assert c["surprising_rate"] == 1.0
    assert c["useful_rate"] == 0.5
    assert c["surprise_useful_rate"] == 0.5   # B9(b) reads exactly this
    b = rates[("laneB", "john")]
    assert b["n"] == 1 and b["dismiss_rate"] == 1.0 and b["surprise_useful_rate"] == 0.0


def test_rates_drops_unknown_group_columns_and_logs(conn, caplog):
    feedback.add(conn, pair_hash="x", surfaced_in="push")
    with caplog.at_level("WARNING", logger="rsb.feedback"):
        (r,) = feedback.rates(conn, group_by=("surfaced_in", "ts; DROP TABLE trace"))
    assert r["surfaced_in"] == "push"          # allowlist still holds
    assert "ts; DROP TABLE trace" in caplog.text  # dropped column surfaced in the log
