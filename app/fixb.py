import logging

from . import llm

# Fix B (spec B4): drop candidates that don't address the query's intent/operator — NEVER
# because their domain differs (off-topic ≠ far-domain). Degrades OPEN on any error: a broken
# gate keeps everything and logs; it never silently starves retrieval.

log = logging.getLogger("rsb.fixb")

_PROMPT = (
    "QUERY: {q}\nOPERATOR: {op}\n\nCANDIDATES:\n{cands}\n\n"
    "Which candidates do NOT address the query's intent/operator? Judge INTENT ONLY — a candidate "
    "from a different field that addresses the same mechanism/intent is ON-intent and must be kept. "
    'Return ONLY JSON: {{"off_intent": [zero-based indices]}} (empty list if all address it).'
)


def relevance_gate(query: str, operator: str, candidates: list[dict], complete):
    if not candidates:
        return [], []
    lines = [f"[{i}] ({c.get('domain', '?')}) {c.get('title', '')} — {c.get('snippet', '')[:200]}"
             for i, c in enumerate(candidates)]
    try:
        raw = complete([{"role": "user", "content": _PROMPT.format(
            q=query, op=operator, cands="\n".join(lines))}], temperature=0.0)
        idx = {int(i) for i in llm.extract_json(raw).get("off_intent", []) if 0 <= int(i) < len(candidates)}
    except Exception as e:  # noqa: BLE001
        log.warning("fixb relevance_gate degraded open: %s", e)
        return list(candidates), []
    if len(idx) >= len(candidates):  # over-zealous gate may not empty the set — keep all, log
        log.warning("fixb tried to drop ALL %d candidates — kept everything", len(candidates))
        return list(candidates), []
    kept = [c for i, c in enumerate(candidates) if i not in idx]
    dropped = [c for i, c in enumerate(candidates) if i in idx]
    if dropped:
        log.info("fixb dropped %d off-intent: %s", len(dropped), [c.get("work_id") for c in dropped])
    return kept, dropped
