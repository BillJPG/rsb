"""B5 citation-integrity validator: catches and cleans violations, logs them, never raises.

Task 4 uses this on the grounded pass — an `[n]` marker with no matching numbered source is a
fabrication (the model hallucinated a citation number) and must be stripped from the visible text,
not just silently dropped, so the log has a record of what the model tried to get away with. Task 5
reuses the same `clean()` on the ungrounded/bridge items: a stray `[n]` leaking into analogy/web
text (citations only belong in grounded prose) or a missing `kind` label both get fixed + logged
rather than crashing the turn. Log-and-surface throughout: a validator that raises would take a
cosmetic citation slip and turn it into a 500.
"""
import re
import uuid
from datetime import datetime, timezone

_MARKER_RE = re.compile(r"\[(\d+)\]")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _log(conn, user_id: str, kind: str, detail: str) -> None:
    if conn is None:  # no conn (e.g. unit tests, or a caller that opts out) — clean silently
        return
    conn.execute(
        "INSERT INTO citation_integrity_log(id,user_id,kind,detail,ts) VALUES(?,?,?,?,?)",
        (str(uuid.uuid4()), user_id, kind, detail, _now()),
    )
    conn.commit()


def _strip_marker(text: str, n) -> str:
    return re.sub(rf"\s?\[{n}\]", "", text)


def _clean_grounded(grounded: list[dict], citations: list[dict], conn, user_id: str) -> tuple[list, list]:
    valid_ns = {c.get("n") for c in citations}
    new_grounded = []
    for seg in grounded:
        text = str((seg or {}).get("text", ""))
        kept = []
        for n in (seg or {}).get("citations") or []:
            if n in valid_ns:
                kept.append(n)
            else:  # marker cites nothing real — remove from the visible text + log, don't trust it
                text = _strip_marker(text, n)
                _log(conn, user_id, "orphan_marker", f"marker [{n}] has no matching numbered source")
        new_grounded.append({"text": text, "citations": kept})

    still_cited = {n for seg in new_grounded for n in seg["citations"]}
    new_citations = [c for c in citations if c.get("n") in still_cited]
    return new_grounded, new_citations


def _clean_ungrounded(ungrounded: list[dict], conn, user_id: str) -> list[dict]:
    out = []
    for item in ungrounded or []:
        item = dict(item or {})
        text = str(item.get("text", ""))
        for n in _MARKER_RE.findall(text):
            text = _strip_marker(text, n)
            _log(conn, user_id, "marker_in_ungrounded", f"marker [{n}] stripped from ungrounded text")
        item["text"] = text
        if not item.get("kind"):
            _log(conn, user_id, "missing_kind", "ungrounded item had no kind; coerced to 'analogy'")
            item["kind"] = "analogy"
        out.append(item)
    return out


def clean(parsed: dict, conn=None, user_id: str = "local") -> dict:
    """Enforce citation-integrity AC on a parsed grounded/ungrounded split. Never raises."""
    try:
        parsed = parsed or {}
        new_grounded, new_citations = _clean_grounded(
            parsed.get("grounded") or [], parsed.get("citations") or [], conn, user_id
        )
        out = {"grounded": new_grounded, "citations": new_citations}
        if "ungrounded" in parsed:  # Task-4-only callers never set this key; no-op for them
            out["ungrounded"] = _clean_ungrounded(parsed.get("ungrounded"), conn, user_id)
        return out
    except Exception:  # noqa: BLE001 — log-and-surface; a validator crash must never sink the turn
        return parsed
