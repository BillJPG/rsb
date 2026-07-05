import logging

log = logging.getLogger("rsb.verify")

_JUDGE_PROMPT = (
    "Does the PASSAGE support the CLAIM? Answer with ONE word: supported (the passage directly "
    "backs the claim), partial (related but incomplete), or unsupported (off-topic or "
    "contradictory).\nCLAIM: {claim}\nPASSAGE: {passage}"
)
_VERDICTS = ("supported", "partial", "unsupported")


def judge_one(claim: str, passage: str, complete) -> str:
    """One entailment verdict via the LLM chokepoint.
    Parse-fail/exception -> 'unknown'."""
    try:
        raw = complete([{"role": "user", "content": _JUDGE_PROMPT.format(
            claim=claim, passage=passage)}], temperature=0.0).lower()
        # First verdict word that appears in response wins (by position)
        positions = {v: raw.find(v) for v in _VERDICTS}
        found = {v: pos for v, pos in positions.items() if pos != -1}
        if found:
            return min(found, key=found.get)
        return "unknown"
    except Exception as e:  # noqa: BLE001
        # an un-judgeable marker is 'unknown', never a turn-killer
        log.warning("verify.judge_one failed: %s", e)
        return "unknown"


def verify_citations(segments, citations, candidates, complete) -> dict:
    """Per-marker entailment over grounded sentences.
    Advisory: annotates, never alters the answer.

    faithfulness = fraction of JUDGED (non-unknown) markers that are
    supported OR partial.
    """
    snippet_by_n = {c.get("n"): (c.get("snippet") or "") for c in (candidates or [])
                    if c.get("n")}
    cited_ns = {c.get("n") for c in (citations or [])}
    markers: list[dict] = []
    judged = 0
    good = 0
    for seg in segments or []:
        text = seg.get("text") or ""
        for n in seg.get("citations") or []:
            if n not in cited_ns or n not in snippet_by_n:
                continue
            verdict = judge_one(text, snippet_by_n[n], complete)
            markers.append({"n": n, "verdict": verdict})
            if verdict != "unknown":
                judged += 1
                if verdict in ("supported", "partial"):
                    good += 1
    faithfulness = good / judged if judged else 1.0
    return {"markers": markers, "faithfulness": faithfulness}
