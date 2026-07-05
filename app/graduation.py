import json
import logging
import pathlib

from . import feedback
from .config import settings

log = logging.getLogger("rsb.graduation")

_R2_DEFAULT = pathlib.Path(__file__).resolve().parent.parent / "reports" / "r2_report.json"


def _r2_passed(r2_path) -> bool:
    """B9(c): the extractor's R2 CI status. Missing/unreadable -> False (never graduate blind)."""
    try:
        data = json.loads(pathlib.Path(r2_path or _R2_DEFAULT).read_text())
        return bool(data.get("passed", False))
    except Exception as e:  # noqa: BLE001 — no CI evidence is a red gate, not a crash
        log.warning("graduation: r2 status unreadable (%s): %s", r2_path, e)
        return False


def graduated(conn, user_id: str = "local", *, r2_path=None) -> dict:
    """B9 predicate: push activates iff coverage AND surprise-useful rate AND R2 CI all hold."""
    row = conn.execute(
        "SELECT COUNT(*) AS n, COUNT(DISTINCT schema_tag) AS k FROM kg_node "
        "WHERE user_id=? AND schema_tag IS NOT NULL",
        (user_id,),
    ).fetchone()
    nodes, tags = row["n"], row["k"]
    coverage_ok = nodes >= settings.grad_min_nodes and tags >= settings.grad_min_schema_tags

    rows = feedback.rates(conn, group_by=("surfaced_in",), user_id=user_id)  # pooled over surfaces
    total = sum((r.get("n") or 0) for r in rows)
    su_rate = (
        sum((r.get("surprise_useful_rate") or 0.0) * (r.get("n") or 0) for r in rows) / total
        if total
        else 0.0
    )
    feedback_ok = su_rate >= settings.grad_min_surprise_useful

    r2_passed = _r2_passed(r2_path)
    return {
        "graduated": bool(coverage_ok and feedback_ok and r2_passed),
        "coverage": {"nodes": nodes, "schema_tags": tags, "ok": coverage_ok},
        "feedback": {"surprise_useful_rate": su_rate, "ok": feedback_ok},
        "r2": {"passed": r2_passed, "ok": r2_passed},
    }
