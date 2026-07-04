import json
import re

# Deictic / continuation markers that signal the query leans on the prior turn. Whole-word,
# case-insensitive. ponytail: keyword heuristic, known ceiling (misses back-references phrased
# without a marker word, and English-only); upgrade path = a classifier only if the miss rate
# proves it matters.
_DEICTIC = {
    "this", "that", "these", "those", "it", "its", "they", "them", "their",
    "same", "such", "above", "previous", "prior", "related", "next", "else",
    "another", "instead", "here", "aforementioned", "former", "latter",
}
_WORD = re.compile(r"[a-z]+")


def looks_contextual(query: str) -> bool:
    return any(w in _DEICTIC for w in _WORD.findall((query or "").lower()))


def load_history(conn, thread_id, k: int = 3) -> list[dict]:
    """Last k user↔assistant turns for a thread, oldest-first. Each: {"query", "topic"}.
    `topic` is the assistant answer's first grounded sentence (best-effort context, never required).
    Returns [] for a new/unknown thread. Never raises — a garbled row degrades to an empty topic."""
    if not thread_id:
        return []
    rows = conn.execute(
        "SELECT role, content, grounded_json FROM message "
        "WHERE thread_id=? ORDER BY created_at, rowid",
        (thread_id,),
    ).fetchall()
    turns: list[dict] = []
    pending_q = None
    for r in rows:
        if r["role"] == "user":
            pending_q = r["content"] or ""
        elif r["role"] == "assistant" and pending_q is not None:
            turns.append({"query": pending_q, "topic": _first_sentence(r["grounded_json"])})
            pending_q = None
    return turns[-k:]


def _first_sentence(grounded_json) -> str:
    try:
        obj = json.loads(grounded_json) if grounded_json else None
        segs = obj.get("segments") if isinstance(obj, dict) else obj
        text = (segs[0].get("text") if segs else "") or ""
    except Exception:  # noqa: BLE001 — context is best-effort; a bad row just contributes no topic
        return ""
    return text[:160]
