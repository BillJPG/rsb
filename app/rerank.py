import logging
import math

log = logging.getLogger("rsb.rerank")


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def rrf(rankings: list[list[int]], k: int = 60) -> dict[int, float]:
    """Reciprocal Rank Fusion: score(i) = sum over rankings of 1/(k + rank_i).

    Higher = better.
    """
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, idx in enumerate(ranking):
            scores[idx] = scores.get(idx, 0.0) + 1.0 / (k + rank)
    return scores


def dedup_by_url(cands: list[dict]) -> list[dict]:
    seen: set = set()
    out = []
    for c in cands:
        u = c.get("url")
        if u and u in seen:
            continue
        if u:
            seen.add(u)
        out.append(c)
    return out


def _passage(c: dict) -> str:
    return (c.get("snippet") or c.get("title") or "").strip()


def rerank(
    query, candidates, *, embed, cross=None, k_out=None, conn=None
) -> list[dict]:
    """Rerank candidates: RRF(dense-cosine rank, provider order) → optional cross-encoder.

    Returns top k_out dicts in reranked order with a `rerank` sub-dict {dense, rrf, rank}.

    `embed`/`cross` are injected (tests stub them). On any embed failure, degrade to the
    incoming order truncated to k_out (zero-silent-failure: log + proceed, never 500,
    never fabricate scores).
    """
    from .config import settings

    k_out = k_out or settings.rerank_k
    cands = dedup_by_url([dict(c) for c in (candidates or [])])
    if not cands:
        return []

    dense_scores = [0.0] * len(cands)
    try:
        vectors = embed([query] + [_passage(c) for c in cands])
        qv, cvs = vectors[0], vectors[1:]
        dense_scores = [cosine(qv, v) for v in cvs]
    except Exception as e:  # noqa: BLE001 — degrade to provider order
        log.warning("rerank: embed failed, falling back to provider order: %s", e)
        return cands[:k_out]

    dense_rank = sorted(range(len(cands)), key=lambda i: dense_scores[i], reverse=True)
    provider_rank = list(
        range(len(cands))
    )  # order candidates arrived = the lexical/provider signal
    fused = rrf([dense_rank, provider_rank])
    # Tie-break on dense score in case of RRF score equality (common with few candidates).
    order = sorted(
        range(len(cands)), key=lambda i: (fused[i], dense_scores[i]), reverse=True
    )

    if cross is not None:
        order = _apply_cross(query, cands, order, cross)

    out = []
    for rank, i in enumerate(order[:k_out]):
        c = cands[i]
        c["rerank"] = {
            "dense": round(dense_scores[i], 4),
            "rrf": round(fused[i], 6),
            "rank": rank,
        }
        out.append(c)
    return out


def _apply_cross(query, cands, order, cross):
    """Rerank the RRF top-15 with a cross-encoder; leave the tail in RRF order.

    (See Task 5.)
    """
    return order
