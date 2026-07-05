import logging

from . import llm

log = logging.getLogger("rsb.decompose")

_PROMPT = (
    "Break this research question into 2-3 SHORT standalone search queries "
    "covering its distinct aspects. Each must be a self-contained query a "
    "search engine can answer; do not repeat the original question. If the "
    "question is simple/atomic, return an empty list.\n"
    'QUESTION: {q}\nReturn ONLY JSON: {{"sub_queries": ["...", "..."]}}'
)


def decompose(query: str, complete) -> list[str]:
    """0-3 standalone sub-queries for retrieval fan-out. [] on any failure
    (degrade-open)."""
    try:
        raw = complete(
            [{"role": "user", "content": _PROMPT.format(q=query)}],
            temperature=0.0,
        )
        d = llm.extract_json(raw)
        out: list[str] = []
        for s in d.get("sub_queries") or []:
            s = str(s or "").strip()
            if (
                s
                and s.lower() != (query or "").strip().lower()
                and s not in out
            ):
                out.append(s)
        return out[:3]
    except Exception as e:  # noqa: BLE001
        # No decomposition is honest; the turn proceeds single-query
        log.warning("decompose failed: %s", e)
        return []
