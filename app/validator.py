"""B5 citation-integrity validator: catches and cleans violations, logs them, never raises.

Task 4 uses this on the grounded pass — an `[n]` marker with no matching numbered source is a
fabrication (the model hallucinated a citation number) and must be stripped from the visible text,
not just silently dropped, so the log has a record of what the model tried to get away with. Task 5
reuses the same rules on the ungrounded/bridge items: a stray `[n]` leaking into analogy/web
text (citations only belong in grounded prose) or a missing `kind` label both get fixed + logged
rather than crashing the turn. Log-and-surface throughout: a validator that raises would take a
cosmetic citation slip and turn it into a 500.

Audit-log durability: the `citation_integrity_log` INSERT is best-effort and isolated in `_log` —
a broken/missing table must never unwind text that has *already* been cleaned in memory. Only the
INSERT+commit is wrapped; everything upstream of it (marker stripping, kind coercion) has already
produced its correct result by the time `_log` is called, so a log failure can only cost the audit
trail, never correctness of the returned text.
"""
import logging
import re
import uuid
from datetime import datetime, timezone

logger = logging.getLogger("rsb.validator")

_MARKER_RE = re.compile(r"\[(\d+)\]")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _log(conn, user_id: str, kind: str, detail: str) -> None:
    if conn is None:  # no conn (e.g. unit tests, or a caller that opts out) — clean silently
        return
    try:
        conn.execute(
            "INSERT INTO citation_integrity_log(id,user_id,kind,detail,ts) VALUES(?,?,?,?,?)",
            (str(uuid.uuid4()), user_id, kind, detail, _now()),
        )
        conn.commit()
    except Exception as exc:  # noqa: BLE001 — audit log is best-effort; cleaned text must survive
        logger.warning("citation_integrity_log write failed (kind=%s): %s", kind, exc)


def _strip_marker(text: str, n) -> str:
    return re.sub(rf"\s?\[{n}\]", "", text)


def _strip_markers(text: str, ns) -> str:
    for n in ns:
        text = _strip_marker(text, n)
    # a marker that opened a paragraph leaves a leading space once removed (the regex only eats
    # whitespace BEFORE the marker, not after) — lstrip clears that artifact.
    return text.lstrip()


def _clean_grounded(grounded: list[dict], citations: list[dict], conn, user_id: str) -> tuple[list, list]:
    valid_ns = {c.get("n") for c in citations}
    new_grounded = []
    for seg in grounded:
        text = str((seg or {}).get("text", ""))
        ns = list((seg or {}).get("citations") or [])
        kept = [n for n in ns if n in valid_ns]
        orphans = sorted({n for n in ns if n not in valid_ns})  # dedupe: one log row per distinct marker
        if orphans:
            text = _strip_markers(text, orphans)
            for n in orphans:  # marker cites nothing real — remove from the visible text + log it
                _log(conn, user_id, "orphan_marker", f"marker [{n}] has no matching numbered source")
        new_grounded.append({"text": text, "citations": kept})

    still_cited = {n for seg in new_grounded for n in seg["citations"]}
    new_citations = [c for c in citations if c.get("n") in still_cited]
    return new_grounded, new_citations


def clean_ungrounded(items: list[dict], valid_ns=None, conn=None, user_id: str = "local") -> list[dict]:
    """Strip stray `[n]` markers and coerce a missing `kind` on ungrounded/bridge items.

    Citations belong only in grounded prose, so ANY `[n]` marker leaking into an ungrounded or
    bridge claim is stripped — `valid_ns` (the currently-cited grounded numbers) is accepted so the
    log can note whether the leaked marker also happens to be a real citation, but it never gates
    whether the marker gets stripped: an ungrounded claim citing a real source is still wrong.
    """
    valid_ns = valid_ns or set()
    out = []
    for item in items or []:
        item = dict(item or {})
        text = str(item.get("text", ""))
        markers = sorted({int(n) for n in _MARKER_RE.findall(text)})  # dedupe before logging
        if markers:
            text = _strip_markers(text, markers)
            for n in markers:
                note = "a valid citation number" if n in valid_ns else "not a real citation"
                _log(conn, user_id, "marker_in_ungrounded",
                     f"marker [{n}] ({note}) stripped from ungrounded text")
        item["text"] = text
        if not item.get("kind"):
            _log(conn, user_id, "missing_kind", "ungrounded item had no kind; coerced to 'analogy'")
            item["kind"] = "analogy"
        out.append(item)
    return out


def clean(parsed: dict, conn=None, user_id: str = "local") -> dict:
    """Enforce citation-integrity AC on a parsed grounded/ungrounded split. Never raises.

    The outer try/except here guards against genuinely malformed `parsed` input — it is no longer
    the safety net for logging failures, since `_log` swallows those itself. That means finished
    text-cleaning always survives even if the audit-log write fails.
    """
    try:
        parsed = parsed or {}
        new_grounded, new_citations = _clean_grounded(
            parsed.get("grounded") or [], parsed.get("citations") or [], conn, user_id
        )
        out = {"grounded": new_grounded, "citations": new_citations}
        if "ungrounded" in parsed:  # Task-4-only callers never set this key; no-op for them
            valid_ns = {c.get("n") for c in new_citations}
            out["ungrounded"] = clean_ungrounded(parsed.get("ungrounded"), valid_ns, conn, user_id)
        return out
    except Exception:  # noqa: BLE001 — log-and-surface; a validator crash must never sink the turn
        return parsed
