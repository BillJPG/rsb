import math

from . import schemalib

# Structural distance on the canonical skeleton — deterministic sparse features over the CLOSED
# predicate vocabulary. Deliberately NOT a text embedding: the feature space is the relation
# chain itself, so distance cannot degenerate into topical cosine (spec B1 invariant).
# ponytail: unigrams + ordered bigrams; swap skeleton_vector for a learned embedding only if the
# R2 suite shows the distance component (not the extractor) is what misses thresholds.

SAME_BAND = 0.35  # tuned same-structure band; R2 owns tuning — change is a deliberate versioned edit

# Tag-anchor confirmation band — a shared schema_tag alone is NOT shared structure (spec:
# systematicity = skeleton transfer); same-tag pairs must ALSO sit within this looser
# skeleton-distance band. Chosen empirically 2026-07-02 from the qwen3.5:27b extraction table over
# every same-tag R2 TRUE pair + the two tier3 tag-collision hard negatives:
#   TRUE same-tag distances: 0.00, 0.00, 0.66, 0.74*, 0.33, 0.86*, 0.60, 0.15, 0.60  (* sacrificed)
#   HARDNEG market-crash↔program-crash (both 'cascade')      0.74  → cut by this band
#   HARDNEG bank-run↔marathon-wall    (both 'tipping-point') 0.35  → NOT separable (inside every
#                                                                    band that keeps any TRUE pair)
# No band keeps all TRUE pairs while cutting both hard negatives (that needs ≥0.86, which keeps
# both). 0.70 sacrifices TRUE[3] critical-slowing (0.7418) + TRUE[6] arms-race (0.8571) and cuts
# HARDNEG[1]; HARDNEG[4] remains the single allowed tier3 false match → gate green at ZERO margin
# (tier1 exactly 0.80, tier3 exactly 0.10). The matcher family is at its ceiling here — the next
# lever is hosted-model extraction or richer skeleton features, not further band tuning.
TAG_CONFIRM_BAND = 0.70

_KNOWN = frozenset(schemalib.PREDICATES) - {"OTHER_RELATION"}


def skeleton_vector(skeleton: list[dict]) -> dict[str, float]:
    """Sparse features over the CLOSED vocabulary only — un-normalized strings never count."""
    rels = [s.get("relation", "") for s in (skeleton or [])]
    v: dict[str, float] = {}
    for r in rels:
        if r in _KNOWN:
            v[r] = v.get(r, 0.0) + 1.0
    # bigrams over the ORIGINAL chain — an unknown middle step breaks adjacency, it must not
    # manufacture a bigram between relations that were never actually next to each other
    for a, b in zip(rels, rels[1:]):
        if a in _KNOWN and b in _KNOWN:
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
    """Hybrid match (spec B1): schema_tag anchor CONFIRMED by skeleton distance, or distance rescue.

    A shared label alone is not shared structure (systematicity = skeleton transfer): a same-tag
    pair must also pass TAG_CONFIRM_BAND — looser than the no-tag rescue band, but a real check.
    'other' is an honest non-answer, never a match key; distance may only rescue pairs where
    both extractions found a real schema.
    """
    t1, t2 = e1.get("schema_tag"), e2.get("schema_tag")
    if t1 in (None, "", "other") or t2 in (None, "", "other"):
        return False
    d = distance(skeleton_vector(e1.get("skeleton", [])), skeleton_vector(e2.get("skeleton", [])))
    if t1 == t2:
        return d <= TAG_CONFIRM_BAND
    return d <= SAME_BAND
