import hashlib
import logging
import uuid
from datetime import datetime, timezone

log = logging.getLogger("rsb.feedback")

# B10 feedback store. Every surfaced bridge (Lane C payload, Lane B garnish, Lane A opt-in, push)
# renders two one-tap toggles — "Surprising?" and "Useful?" — plus dismiss. B9's graduation trigger
# and R1's eval both starve without these rows, so capture starts at pull (spec invariant).

_ALLOWED_GROUPS = {"surfaced_in", "mode", "user_id"}


def pair_hash(a: str, b: str) -> str:
    """Canonical id for an unordered node/work pair — shared by B10 rows and B8 dedup/cooldown."""
    lo, hi = sorted([a or "", b or ""])
    return hashlib.sha1(f"{lo}|{hi}".encode()).hexdigest()[:16]


def add(
    conn,
    *,
    pair_hash: str,
    surfaced_in: str,
    user_id: str = "local",
    mode: str | None = None,
    surprising: bool | None = None,
    useful: bool | None = None,
    dismissed: bool = False,
    note: str | None = None,
) -> str:
    fid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO bridge_feedback(id,user_id,pair_hash,surfaced_in,mode,surprising,useful,"
        "dismissed,note,ts) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (
            fid, user_id, pair_hash, surfaced_in, mode,
            None if surprising is None else int(surprising),
            None if useful is None else int(useful),
            int(dismissed), note, datetime.now(timezone.utc).isoformat(),
        ),
    )
    conn.commit()
    return fid


def rates(conn, group_by=("surfaced_in", "mode"), *, user_id: str | None = None) -> list[dict]:
    cols = [c for c in group_by if c in _ALLOWED_GROUPS]  # allowlist, never interpolate input
    dropped = [c for c in group_by if c not in _ALLOWED_GROUPS]
    if dropped:
        log.warning("rates(): dropped unknown group_by columns %s", dropped)
    if not cols:
        cols = ["surfaced_in"]
    sel = ",".join(cols)
    where = " WHERE user_id = ?" if user_id is not None else ""
    params = (user_id,) if user_id is not None else ()
    rows = conn.execute(
        f"SELECT {sel}, COUNT(*) AS n, "
        "AVG(COALESCE(surprising,0)) AS surprising_rate, "
        "AVG(COALESCE(useful,0)) AS useful_rate, "
        "AVG(CASE WHEN surprising=1 AND useful=1 THEN 1.0 ELSE 0.0 END) AS surprise_useful_rate, "
        "AVG(dismissed) AS dismiss_rate "
        f"FROM bridge_feedback{where} GROUP BY {sel}",
        params,
    ).fetchall()
    return [dict(r) for r in rows]
