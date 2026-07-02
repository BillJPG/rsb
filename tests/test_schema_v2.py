"""v2 schema baseline: user_id on every table, trace_id on message, new ops tables."""
from app import db

V1_TABLES = ["thread", "message", "embedding", "kg_node", "kg_edge",
             "query_log", "citation", "openalex_cache"]


def _cols(conn, table):
    return {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}


def test_fresh_db_has_v2_schema():
    c = db.connect(":memory:")
    db.init_db(c)
    for t in V1_TABLES:
        assert "user_id" in _cols(c, t), f"{t} missing user_id"
    assert "trace_id" in _cols(c, "message")
    for t in ("trace", "bridge_feedback", "fixture"):
        assert c.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?", (t,)
        ).fetchone(), f"missing table {t}"
    # spec B11 column set, verbatim (output stored as output_json)
    assert {"trace_id", "user_id", "stage", "input_digest", "output_json",
            "model", "tokens_in", "tokens_out", "latency_ms", "ts"} <= _cols(c, "trace")
    # spec B10 column set, verbatim
    assert {"id", "user_id", "pair_hash", "surfaced_in", "mode",
            "surprising", "useful", "dismissed", "ts"} <= _cols(c, "bridge_feedback")


def test_migrate_upgrades_a_v1_database_in_place():
    c = db.connect(":memory:")
    # minimal v1-shaped tables (no user_id, no trace_id)
    c.execute("CREATE TABLE thread (id TEXT PRIMARY KEY, title TEXT, created_at TEXT NOT NULL)")
    c.execute("CREATE TABLE message (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, "
              "role TEXT NOT NULL, created_at TEXT NOT NULL)")
    c.execute("INSERT INTO thread(id,title,created_at) VALUES('t1','old','2026-01-01')")
    db.init_db(c)  # runs migrate() internally
    assert "user_id" in _cols(c, "thread")
    assert "trace_id" in _cols(c, "message")
    # old rows adopt the default without data loss
    row = c.execute("SELECT title, user_id FROM thread WHERE id='t1'").fetchone()
    assert row["title"] == "old" and row["user_id"] == "local"
    db.init_db(c)  # idempotent — second run must not raise
