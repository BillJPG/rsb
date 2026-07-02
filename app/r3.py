import random
import uuid

# R3 model-ceiling check (spec R3): same queries through two generators; blinded human rating of
# sterility + systematicity; decision rule = strong model stays default iff it beats local by
# ≥20% RELATIVE on the combined score (n≥30 items). 2026-07-02 reality: no hosted API key in
# rsb/.env, so the default comparison is local-small vs local-large (qwen3.5 9b vs 27b) — the
# harness is model-agnostic; rerun with a hosted model when a key lands (OPEN_QUESTIONS item).

_ANALOGY_PROMPT = (
    "Offer ONE structural analogy from a DIFFERENT field that shares the causal mechanism of "
    "this question, in 2-3 sentences. Name the mapping — what plays which role — not just the "
    "vibe.\nQUESTION: {q}"
)

QUERIES: list[str] = [
    "Why do fast-growing online communities so often collapse after their peak?",
    "Why do startups that blitzscale often implode once funding slows?",
    "What makes a species invasive in one ecosystem and harmless in another?",
    "Why do some traffic jams form with no accident or obstacle at all?",
    "How can a small interest-rate change tip an economy into recession?",
    "Why do antibiotic-resistant infections emerge fastest in hospitals?",
    "What causes a power grid to fail in a cascading blackout?",
    "Why does a habit become harder to break the longer it persists?",
    "How do minor software workarounds accumulate into unmaintainable systems?",
    "Why do fisheries collapse suddenly rather than declining gradually?",
    "What lets misinformation outrun corrections on social platforms?",
    "Why do housing bubbles keep inflating after everyone suspects a bubble?",
    "How does one team's overtime culture spread across a company?",
    "Why do glaciers melt slowly for decades and then disintegrate quickly?",
    "What makes supply chains fragile to small demand shocks?",
]


def generate_items(queries, complete_a, complete_b, label_a, label_b, seed: int = 7) -> list[dict]:
    items = []
    for q in queries:
        for label, complete in ((label_a, complete_a), (label_b, complete_b)):
            text = complete([{"role": "user", "content": _ANALOGY_PROMPT.format(q=q)}],
                            temperature=0.7)
            items.append({"item_id": str(uuid.uuid4())[:8], "query": q,
                          "text": text.strip(), "hidden_model": label})
    random.Random(seed).shuffle(items)
    return items


def score(items, ratings) -> dict:
    by_model: dict[str, list[float]] = {}
    for it in items:
        r = ratings.get(it["item_id"])
        if not r:
            continue  # unrated items simply don't count; n is reported
        combined = (float(r["sterility"]) + float(r["systematicity"])) / 2.0
        by_model.setdefault(it["hidden_model"], []).append(combined)
    scores = {m: sum(v) / len(v) for m, v in by_model.items() if v}
    if len(scores) < 2:
        return {"scores": scores, "relative_gap": 0.0, "verdict": "insufficient-ratings",
                "n_rated": sum(len(v) for v in by_model.values())}
    (m_hi, hi), (m_lo, lo) = sorted(scores.items(), key=lambda kv: -kv[1])
    gap = (hi - lo) / lo if lo > 0 else float("inf")
    verdict = "strong-model-default" if gap >= 0.20 else "pipeline-side-ceiling"
    return {"scores": scores, "relative_gap": gap, "verdict": verdict, "winner": m_hi,
            "n_rated": sum(len(v) for v in by_model.values())}
