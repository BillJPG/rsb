import math

# Structural distance on the canonical skeleton — deterministic sparse features over the CLOSED
# predicate vocabulary. Deliberately NOT a text embedding: the feature space is the relation
# chain itself, so distance cannot degenerate into topical cosine (spec B1 invariant).
# ponytail: unigrams + ordered bigrams; swap skeleton_vector for a learned embedding only if the
# R2 suite shows the distance component (not the extractor) is what misses thresholds.

SAME_BAND = 0.35  # tuned same-structure band; R2 owns tuning — change is a deliberate versioned edit


def skeleton_vector(skeleton: list[dict]) -> dict[str, float]:
    rels = [s.get("relation", "") for s in (skeleton or []) if s.get("relation") != "OTHER_RELATION"]
    v: dict[str, float] = {}
    for r in rels:
        v[r] = v.get(r, 0.0) + 1.0
    for a, b in zip(rels, rels[1:]):
        k = f"{a}>{b}"
        v[k] = v.get(k, 0.0) + 1.0
    return v


def distance(a: dict, b: dict) -> float:
    if not a or not b:
        return 1.0
    dot = sum(w * b.get(k, 0.0) for k, w in a.items())
    na = math.sqrt(sum(w * w for w in a.values()))
    nb = math.sqrt(sum(w * w for w in b.values()))
    if na == 0.0 or nb == 0.0:
        return 1.0
    return 1.0 - dot / (na * nb)


def same_structure(e1: dict, e2: dict) -> bool:
    """Hybrid match (spec B1): discrete schema_tag anchor OR canonical-skeleton distance.

    'other' is an honest non-answer, never a match key; distance may only rescue pairs where
    both extractions found a real schema.
    """
    t1, t2 = e1.get("schema_tag"), e2.get("schema_tag")
    if t1 == t2 and t1 not in (None, "", "other"):
        return True
    if t1 in (None, "", "other") or t2 in (None, "", "other"):
        return False
    d = distance(skeleton_vector(e1.get("skeleton", [])), skeleton_vector(e2.get("skeleton", [])))
    return d <= SAME_BAND
