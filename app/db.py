import pathlib
import sqlite3

_SCHEMA = pathlib.Path(__file__).parent / "schema.sql"

# Pre-v2 databases lack these columns; CREATE IF NOT EXISTS won't add them, ALTER does.
# ponytail: additive column migrations only — real migration tooling when a column ever changes type.
_MIGRATIONS: dict[str, dict[str, str]] = {
    "thread": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
    "message": {"user_id": "TEXT NOT NULL DEFAULT 'local'", "trace_id": "TEXT",
                "bridge_json": "TEXT", "followups_json": "TEXT", "bridge_note": "TEXT",
                "citation_check_json": "TEXT"},
    "embedding": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
    "kg_node": {"user_id": "TEXT NOT NULL DEFAULT 'local'", "schema_tag": "TEXT",
                "skeleton_json": "TEXT", "schema_lib_version": "TEXT"},
    "kg_edge": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
    "query_log": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
    "citation": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
    "openalex_cache": {"user_id": "TEXT NOT NULL DEFAULT 'local'"},
}


def connect(path: str) -> sqlite3.Connection:
    if path != ":memory:":
        pathlib.Path(path).parent.mkdir(parents=True, exist_ok=True)
    # check_same_thread=False: the Task-6 SSE adapter runs turn.run in a worker thread while the
    # generator drains a queue on the request thread. Only ONE thread ever touches a given conn at a
    # time (worker does all DB work; the generator only reads the queue), so disabling the guard is
    # safe and required for the streaming path.
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    if path != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    return conn


def migrate(conn: sqlite3.Connection) -> None:
    for table, cols in _MIGRATIONS.items():
        have = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
        if not have:  # table doesn't exist yet — schema.sql will create it in full
            continue
        for col, ddl in cols.items():
            if col not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}")
    conn.commit()


def init_db(conn: sqlite3.Connection) -> None:
    migrate(conn)  # upgrade pre-v2 tables BEFORE executescript (schema.sql only creates missing ones)
    conn.executescript(_SCHEMA.read_text())
    conn.commit()
