import logging

from . import llm

log = logging.getLogger("rsb.deep")

_REFLECT_PROMPT = (
    "You are one step in an iterative research loop.\n"
    "QUESTION: {q}\n\n"
    "EVIDENCE GATHERED SO FAR:\n{evidence}\n\n"
    "Is this evidence sufficient to write a well-grounded, multi-source answer? If NOT, "
    "list 1-3 NEW short search queries covering exactly what is still missing (no repeats "
    "of prior angles). Return ONLY JSON: {{\"sufficient\": true|false, \"new_queries\": "
    "[\"...\"]}}"
)


def reflect(query: str, evidence_lines: list[str], complete) -> dict:
    """One reflect step: enough evidence? If not, what to search next.

    Failure = honest stop. Any exception returns {"sufficient": True, "new_queries": []}.
    """
    try:
        prompt = _REFLECT_PROMPT.format(
            q=query, evidence="\n".join(evidence_lines) or "(none)"
        )
        d = llm.extract_json(complete([{"role": "user", "content": prompt}],
                                       temperature=0.0))
        new_q = [str(s).strip() for s in (d.get("new_queries") or [])
                 if str(s or "").strip()][:3]
        return {"sufficient": bool(d.get("sufficient", True)), "new_queries": new_q}
    except Exception as e:  # noqa: BLE001 — a broken reflect stops the loop, never loops blind
        log.warning("deep.reflect failed: %s", e)
        return {"sufficient": True, "new_queries": []}
