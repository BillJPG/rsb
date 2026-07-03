import hashlib
import json
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

# B11 tracing. Every pipeline stage persists one row; a trace_id groups one run. Purpose (spec B11):
# telephone-game degradation is diagnosable per stage, R1 reuses traces as eval material,
# regenerate-in-other-mode reuses cached stage output, latency budgets are measured — not vibes.


def new_trace_id() -> str:
    return str(uuid.uuid4())


def digest(obj) -> str:
    return hashlib.sha1(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()[:16]


def record(
    conn,
    trace_id: str,
    stage: str,
    *,
    user_id: str = "local",
    input_digest: str | None = None,
    output=None,
    model: str | None = None,
    tokens_in: int | None = None,
    tokens_out: int | None = None,
    latency_ms: float = 0.0,
) -> None:
    conn.execute(
        "INSERT INTO trace(id,trace_id,user_id,stage,input_digest,output_json,model,"
        "tokens_in,tokens_out,latency_ms,ts) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (
            str(uuid.uuid4()), trace_id, user_id, stage, input_digest,
            json.dumps(output, default=str) if output is not None else None,
            model, tokens_in, tokens_out, latency_ms,
            datetime.now(timezone.utc).isoformat(),
        ),
    )
    conn.commit()


@contextmanager
def span(conn, trace_id: str, stage: str, *, user_id: str = "local", inp=None, model: str | None = None):
    """Time a stage and persist it on exit. Caller puts its result in box['output'].

    Records even when the body raises (log-and-surface): the failed stage appears in the trace
    with no output, then the exception propagates.
    """
    t0 = time.perf_counter()
    box: dict = {}
    try:
        yield box
    finally:
        record(
            conn, trace_id, stage, user_id=user_id,
            input_digest=digest(inp) if inp is not None else None,
            output=box.get("output"), model=model,
            tokens_in=box.get("tokens_in"), tokens_out=box.get("tokens_out"),
            latency_ms=(time.perf_counter() - t0) * 1000.0,
        )


def get_trace(conn, trace_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT stage,input_digest,output_json,model,tokens_in,tokens_out,latency_ms,ts "
        "FROM trace WHERE trace_id=? ORDER BY ts, rowid",
        (trace_id,),
    ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        oj = d.pop("output_json")
        d["output"] = json.loads(oj) if oj else None
        out.append(d)
    return out


def stage_latencies(conn) -> dict[str, dict]:
    """Per-stage p50/p95 from one query (nearest-rank percentile over sorted latencies)."""
    rows = conn.execute("SELECT stage, latency_ms FROM trace ORDER BY stage, latency_ms").fetchall()
    by: dict[str, list[float]] = {}
    for r in rows:
        by.setdefault(r["stage"], []).append(r["latency_ms"])

    def pct(v: list[float], p: float) -> float:
        return v[min(len(v) - 1, int(round(p * (len(v) - 1))))]

    return {s: {"p50": pct(v, 0.5), "p95": pct(v, 0.95), "n": len(v)} for s, v in by.items()}
