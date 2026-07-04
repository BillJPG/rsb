"""§8 latency report: per-lane p50/p95 for the RSB v2 two-phase pull engine (app/turn.py), checked
against the spec's budget table. Read-only over `trace` + `message`; never mutates data.

Usage:
    .venv/bin/python scripts/latency_report.py [--db PATH] [--enforce]

`--enforce` exits 1 when any lane's p95 breaches its §8 budget (R4 regression wiring lands later —
this script is report-only by default, per the task brief).

Trace-to-lane join: `message` rows (role='assistant') carry both `trace_id` and `lane`
(app/turn.py's INSERT). We DISTINCT the (trace_id, lane) pairs before touching `trace`, so a
regenerate-in-other-mode turn (Task 7: same trace_id, a SECOND message row, no new trace spans —
turn.regenerate never calls trace.span/trace.record) is counted once, not twice.

Metric proxies (traces don't carry a literal "byte hit the wire" timestamp, so these are honest
reconstructions from stage spans, not a measurement of the wire itself — documented here per the
task brief rather than left as a silent assumption):

  first_token_ms = gate_ms + retrieve_ms
      Streaming begins at the FIRST synthesize token (app/turn.py's `token` SSE events are emitted
      only inside the `synthesize` span). gate+retrieve is everything that runs before that span
      opens, so it's a slight UNDERcount (excludes the model's true per-call time-to-first-token
      inside synthesize) but needs no new instrumentation and is the right order of magnitude for
      budget-checking against §8's "first streamed token" column.

  grounded_ms = first_token_ms + synthesize_ms
      Exactly the wall-clock from turn start to the `grounded` SSE event — §8's "grounded answer
      complete" column, measured directly (gate+retrieve+synthesize IS that wall-clock).

  bridge_complete_ms = grounded_ms + join_wait_ms + bridge_ms
      The extract worker is submitted to its ThreadPoolExecutor right before the `retrieve` span
      opens (app/turn.py) and runs in parallel with retrieve+synthesize. By the time the grounded
      pass finishes, extract_ms of wall-clock has elapsed since that submit; retrieve_ms+
      synthesize_ms of that SAME wall-clock already happened concurrently on the main thread. So
      the additional wait the main thread pays at the join point is only the excess:
          join_wait_ms = max(0, extract_ms - (retrieve_ms + synthesize_ms))
      (0 when extraction finishes before the grounded pass does — the common case; positive when
      the 27b extractor is still running at grounded-complete). `bridge_ms` is the `bridge` trace
      span itself — router.route/reframe, the reframe's own systematicity extraction (which runs
      SYNCHRONOUSLY inside that span, not in parallel), and bridge_pass. A turn with no bridge span
      at all (Lane A without opt-in) yields `bridge_complete_ms=None` — not attempted, not "0ms".

Budgets: copied verbatim from spec §8 (RSB_full_system_build_spec_v2.md, "n/a" -> None below).
"""
import argparse
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import db  # noqa: E402
from app.config import settings  # noqa: E402

# §8 budget table, verbatim, in SECONDS (module constant so the offline test can pin it against
# the spec independently of the report math that consumes it).
BUDGETS_S: dict[str, dict[str, float | None]] = {
    "A": {"first_token": 3, "grounded": 10, "bridge": None, "hard_timeout": 20},
    "B": {"first_token": 5, "grounded": 20, "bridge": 30, "hard_timeout": 45},
    "C": {"first_token": 10, "grounded": 25, "bridge": 35, "hard_timeout": 60},
}

# metric key (as computed by derive_metrics/aggregate) -> the BUDGETS_S column it's checked against
_METRIC_BUDGET_KEY = {
    "first_token_ms": "first_token",
    "grounded_ms": "grounded",
    "bridge_complete_ms": "bridge",
}
METRICS = tuple(_METRIC_BUDGET_KEY)


def _percentile(values: list[float], p: float) -> float:
    """Nearest-rank percentile — identical algorithm to app/trace.py's stage_latencies, so this
    report and the /admin/latency endpoint never disagree on what "p95" means."""
    v = sorted(values)
    return v[min(len(v) - 1, int(round(p * (len(v) - 1))))]


def load_turns(conn) -> list[dict]:
    """One row per DISTINCT (trace_id, lane) completed/regenerated turn, with each stage's
    latency_ms. Read-only: SELECTs the `message`+`trace` tables the running app already writes."""
    pairs = conn.execute(
        "SELECT DISTINCT trace_id, lane FROM message "
        "WHERE role='assistant' AND trace_id IS NOT NULL AND lane IS NOT NULL"
    ).fetchall()
    turns = []
    for row in pairs:
        trace_id, lane = row["trace_id"], row["lane"]
        stage_rows = conn.execute(
            "SELECT stage, latency_ms FROM trace WHERE trace_id=?", (trace_id,)
        ).fetchall()
        stages = {r["stage"]: r["latency_ms"] for r in stage_rows}
        turns.append({"trace_id": trace_id, "lane": lane, "stages": stages})
    return turns


def derive_metrics(turn: dict) -> dict:
    """Apply the three proxy formulas (module docstring) to one turn's stage latencies."""
    s = turn["stages"]
    gate_ms = s.get("gate", 0.0)
    retrieve_ms = s.get("retrieve", 0.0)
    synth_ms = s.get("synthesize", 0.0)
    extract_ms = s.get("extract", 0.0)
    bridge_ms = s.get("bridge")  # None -> bridge never attempted this turn (not "0ms")

    first_token_ms = gate_ms + retrieve_ms
    grounded_ms = first_token_ms + synth_ms
    join_wait_ms = max(0.0, extract_ms - (retrieve_ms + synth_ms))
    bridge_complete_ms = None if bridge_ms is None else grounded_ms + join_wait_ms + bridge_ms

    return {
        "trace_id": turn["trace_id"],
        "lane": turn["lane"],
        "first_token_ms": first_token_ms,
        "grounded_ms": grounded_ms,
        "join_wait_ms": join_wait_ms,
        "bridge_complete_ms": bridge_complete_ms,
    }


def aggregate(metrics_rows: list[dict]) -> dict:
    """Per-lane p50/p95/n for each metric. A metric with no data points for a lane (e.g. Lane A
    turns that never attempted a bridge) is simply absent from that lane's dict — never faked as 0."""
    by_lane: dict[str, dict[str, list[float]]] = {}
    for m in metrics_rows:
        series = by_lane.setdefault(m["lane"], {k: [] for k in METRICS})
        for k in METRICS:
            v = m[k]
            if v is not None:
                series[k].append(v)

    out: dict[str, dict] = {}
    for lane, series in by_lane.items():
        out[lane] = {
            k: {"p50": _percentile(vals, 0.5), "p95": _percentile(vals, 0.95), "n": len(vals)}
            for k, vals in series.items() if vals
        }
    return out


def check_breaches(agg: dict) -> list[dict]:
    """p95 vs §8 budget, per lane per metric. A budget of None (Lane A's bridge column, "n/a" in
    the spec) is never a breach, no matter how large a value would otherwise be recorded."""
    breaches = []
    for lane, metrics in agg.items():
        budgets = BUDGETS_S.get(lane)
        if not budgets:
            continue
        for metric, stat in metrics.items():
            budget_s = budgets.get(_METRIC_BUDGET_KEY[metric])
            if budget_s is None:
                continue
            budget_ms = budget_s * 1000.0
            if stat["p95"] > budget_ms:
                breaches.append({"lane": lane, "metric": metric, "p95_ms": stat["p95"],
                                  "budget_ms": budget_ms})
    return breaches


def build_report(conn) -> dict:
    turns = load_turns(conn)
    metrics_rows = [derive_metrics(t) for t in turns]
    agg = aggregate(metrics_rows)
    return {"per_lane": agg, "breaches": check_breaches(agg), "n_turns": len(turns)}


def print_report(report: dict) -> None:
    print("=== RSB v2 §8 latency report ===")
    if report["n_turns"] == 0:
        print("no turns found (message rows with trace_id+lane) — nothing to report")
        return
    breach_keys = {(b["lane"], b["metric"]) for b in report["breaches"]}
    for lane in ("A", "B", "C"):
        metrics = report["per_lane"].get(lane)
        if not metrics:
            continue
        budgets = BUDGETS_S[lane]
        print(f"\nlane {lane}")
        for metric in METRICS:
            stat = metrics.get(metric)
            budget_key = _METRIC_BUDGET_KEY[metric]
            budget_s = budgets.get(budget_key)
            if stat is None:
                continue
            budget_str = "n/a" if budget_s is None else f"{budget_s * 1000:.0f}ms"
            flag = "BREACH" if (lane, metric) in breach_keys else "ok"
            print(f"  {metric:<20} n={stat['n']:<4} p50={stat['p50']:>9.0f}ms "
                  f"p95={stat['p95']:>9.0f}ms  budget(p95)={budget_str:<8} {flag}")
    print()
    if report["breaches"]:
        print(f"{len(report['breaches'])} breach(es):")
        for b in report["breaches"]:
            print(f"  lane {b['lane']} {b['metric']}: p95={b['p95_ms']:.0f}ms > "
                  f"budget={b['budget_ms']:.0f}ms")
    else:
        print("no breaches")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--db", default=settings.db_path, help="sqlite path (default: settings.db_path)")
    ap.add_argument("--enforce", action="store_true",
                     help="exit 1 if any lane's p95 breaches its §8 budget (R4 wiring; report-only "
                          "by default)")
    args = ap.parse_args(argv)

    conn = db.connect(args.db)
    try:
        db.init_db(conn)  # idempotent migrate — older DBs pre-date message.trace_id/lane
        report = build_report(conn)
    finally:
        conn.close()

    print_report(report)
    return 1 if (args.enforce and report["breaches"]) else 0


if __name__ == "__main__":
    raise SystemExit(main())
