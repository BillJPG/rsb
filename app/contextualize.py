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

_CONDENSE_INSTRUCTION = (
    "Rewrite the LAST question as a single standalone question that a search engine could answer "
    "WITHOUT the conversation. Resolve pronouns and phrases like 'this', 'that', 'the same "
    "structure', 'related' against the history. Keep it faithful to what the user is asking. "
    "Return ONLY the rewritten question, no preamble."
)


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


def condense(history: list[dict], query: str, complete) -> str:
    """Rewrite a contextual query as a standalone question using conversation history.

    Returns the raw query unchanged when:
    - history is empty
    - the query is non-contextual (no deictic markers)
    - the LLM call fails or returns empty (degradation, never raises)
    """
    if not history or not looks_contextual(query):
        return query
    try:
        hist_block = "\n".join(f"Q: {t['query']}\nA: {t['topic']}" for t in history)
        content = (
            f"CONVERSATION SO FAR:\n{hist_block}\n\n"
            f"LAST QUESTION: {query}\n\n{_CONDENSE_INSTRUCTION}"
        )
        out = complete([{"role": "user", "content": content}], temperature=0.0)
        out = (out or "").strip()
        return out or query
    except Exception:  # noqa: BLE001 — condensation is best-effort; degrade to the raw query
        return query
