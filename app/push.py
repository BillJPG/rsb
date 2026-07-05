import json
import logging
import uuid
from datetime import datetime, timedelta, timezone

from . import feedback, graduation, router
from .config import settings

log = logging.getLogger("rsb.push")


def candidates(conn, new_node, user_id: str, *, threshold=None) -> list[dict]:
    """B8 matching: far-domain nodes sharing the new node's schema_tag, ranked by systematicity."""
    threshold = settings.systematicity_threshold if threshold is None else threshold
    tag = new_node.get("schema_tag")
    skel = new_node.get("skeleton") or []
    if not tag or not skel:
        return []
    rows = conn.execute(
        "SELECT id, domain, skeleton_json FROM kg_node "
        "WHERE user_id=? AND schema_tag=? AND id!=? AND kind='topic'",
        (user_id, tag, new_node.get("id")),
    ).fetchall()
    out = []
    for r in rows:
        if (r["domain"] or "") == (new_node.get("domain") or ""):
            continue  # same domain = near, not a cross-domain bridge
        try:
            target_skel = json.loads(r["skeleton_json"]) if r["skeleton_json"] else []
            score = router.systematicity(skel, target_skel)
        except Exception as e:  # noqa: BLE001 — one bad node never sinks the match
            log.warning("push.candidates: %s skeleton unreadable: %s", r["id"], e)
            continue
        if score >= threshold:
            out.append({"pair_hash": feedback.pair_hash(new_node.get("id"), r["id"]),
                        "target_id": r["id"], "target_domain": r["domain"],
                        "systematicity": score})
    out.sort(key=lambda x: x["systematicity"], reverse=True)
    return out


def dedup(conn, cands, user_id: str, *, cooldown_days=None) -> list[dict]:
    """Drop pairs surfaced within the cooldown window OR ever dismissed (no-spam guarantee)."""
    cooldown_days = settings.push_cooldown_days if cooldown_days is None else cooldown_days
    cutoff = datetime.now(timezone.utc) - timedelta(days=cooldown_days)
    blocked: set = set()
    for r in conn.execute(
        "SELECT pair_hash, surfaced_at, dismissed FROM bridge_surfaced WHERE user_id=?",
        (user_id,),
    ):
        if r["dismissed"]:
            blocked.add(r["pair_hash"])
            continue
        try:
            if datetime.fromisoformat(r["surfaced_at"]) >= cutoff:
                blocked.add(r["pair_hash"])
        except (TypeError, ValueError):
            blocked.add(r["pair_hash"])  # unparseable ts -> be conservative, block
    for r in conn.execute(
        "SELECT pair_hash FROM bridge_feedback WHERE user_id=? AND dismissed=1", (user_id,)
    ):
        blocked.add(r["pair_hash"])
    return [c for c in cands if c["pair_hash"] not in blocked]


def push_on_insertion(conn, new_node, user_id: str = "local", *, session_pushed: int = 0,
                      session_id=None, r2_path=None) -> dict:
    """B8 engine: gated by B9 + session cap; surface ONE bridge, queue the rest (no-spam).

    new_node must be {"id", "schema_tag", "domain", "skeleton": <parsed list>} — NOT a raw
    DB row (skeleton_json string won't match).
    """
    if not graduation.graduated(conn, user_id, r2_path=r2_path)["graduated"]:
        return {"surfaced": None, "queued": [], "gated": "not_graduated"}
    if session_pushed >= settings.push_session_cap:
        return {"surfaced": None, "queued": [], "gated": "session_cap"}
    fresh = dedup(conn, candidates(conn, new_node, user_id), user_id)
    if not fresh:
        return {"surfaced": None, "queued": [], "gated": None}
    top, queued = fresh[0], fresh[1:]
    conn.execute(
        "INSERT INTO bridge_surfaced(id,user_id,pair_hash,surfaced_at,dismissed,session_id) "
        "VALUES(?,?,?,?,?,?)",
        (str(uuid.uuid4()), user_id, top["pair_hash"],
         datetime.now(timezone.utc).isoformat(), 0, session_id),
    )
    conn.commit()
    return {"surfaced": top, "queued": queued, "gated": None}
