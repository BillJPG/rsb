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
    "structure', 'related' against the history. When the question refers to a structure or pattern "
    "(e.g. 'this same structure'), anchor it to the most recent turn's Structure label if one is "
    "given, not to an incidental detail of the answer. Keep it faithful to what the user is asking. "
    "Return ONLY the rewritten question, no preamble."
)


def looks_contextual(query: str) -> bool:
    return any(w in _DEICTIC for w in _WORD.findall((query or "").lower()))


def load_history(conn, thread_id, k: int = 3) -> list[dict]:
    """Last k user↔assistant turns for a thread, oldest-first.
    Each: {"query", "topic", "schema_tag"}. `topic` is the assistant answer's first grounded
    sentence; `schema_tag` is that turn's extracted structure label (from its `extract` trace span)
    or None. Returns [] for a new/unknown thread. Never raises — a garbled row degrades to an empty
    topic and a missing/garbled trace to schema_tag=None."""
    if not thread_id:
        return []
    rows = conn.execute(
        "SELECT role, content, grounded_json, trace_id FROM message "
        "WHERE thread_id=? ORDER BY created_at, rowid",
        (thread_id,),
    ).fetchall()
    turns: list[dict] = []
    pending_q = None
    for r in rows:
        if r["role"] == "user":
            pending_q = r["content"] or ""
        elif r["role"] == "assistant" and pending_q is not None:
            turns.append({"query": pending_q, "topic": _first_sentence(r["grounded_json"]),
                          "_trace_id": r["trace_id"]})
            pending_q = None
    recent = turns[-k:]  # resolve schema_tag only for the turns we return (≤ k trace lookups)
    for t in recent:
        t["schema_tag"] = _extract_schema_tag(conn, t.pop("_trace_id"))
    return recent


def _extract_schema_tag(conn, trace_id) -> str | None:
    """The turn's extracted structure label from its `extract` trace span, or None. Best-effort
    context for condensation — never raises (missing/garbled trace just yields no structure)."""
    if not trace_id:
        return None
    try:
        row = conn.execute(
            "SELECT output_json FROM trace WHERE trace_id=? AND stage='extract' ORDER BY rowid LIMIT 1",
            (trace_id,),
        ).fetchone()
        if not row or not row["output_json"]:
            return None
        return (json.loads(row["output_json"]) or {}).get("schema_tag")
    except Exception:  # noqa: BLE001 — best-effort; a missing/garbled trace yields no structure
        return None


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
        hist_block = "\n".join(
            f"Q: {t['query']}\nStructure: {t.get('schema_tag') or 'n/a'}\nA: {t['topic']}"
            for t in history
        )
        content = (
            f"CONVERSATION SO FAR:\n{hist_block}\n\n"
            f"LAST QUESTION: {query}\n\n{_CONDENSE_INSTRUCTION}"
        )
        out = complete([{"role": "user", "content": content}], temperature=0.0)
        out = (out or "").strip()
        return out or query
    except Exception:  # noqa: BLE001 — condensation is best-effort; degrade to the raw query
        return query
