from collections import Counter
from itertools import combinations

import httpx

from . import extractor, r2_data, schemalib, structure

# R2 three-tier extractor validation (spec R2) — the CI gate that owns B1's hard AC.
# Red suite blocks merges to routing (B3) and push (B8). Results are recorded honestly;
# a failing tier is surfaced with its failing pairs, never papered over.

THRESHOLDS = {"tier1_min": 0.80, "tier2_max": 0.10, "tier3_max": 0.10, "paraphrase_min": 0.90}


def _safe_extract(text, complete, conn):
    # Up to 2 bounded retries for transport errors ONLY (3 attempts total) — infra hardening, not
    # gate tuning. Timeouts persist on a loaded box even at generous LLM_TIMEOUT, and 27b has known
    # slow-generation prompts (circuit/hydraulic) that one retry couldn't absorb. A garbage reply
    # (ValueError) is a data point, never retried.
    last_err = None
    for _ in range(3):
        try:
            return extractor.extract(text, complete, conn=conn), None
        except httpx.HTTPError as e:
            last_err = str(e)
        except ValueError as e:
            return None, str(e)
    return None, last_err


def _run_tier(pairs, complete, conn, want_match: bool) -> dict:
    hits, failures = 0, []
    for a, b in pairs:
        ea, err_a = _safe_extract(a, complete, conn)
        eb, err_b = _safe_extract(b, complete, conn)
        if ea is None or eb is None:
            ok = False  # can't verify the pair — counts against the gate in every tier, never as a silent pass
            err = " | ".join(e for e in (err_a, err_b) if e)
        else:
            matched = structure.same_structure(ea, eb)
            ok = matched if want_match else not matched
            err = None
        if ok:
            hits += 1
        else:
            failures.append({
                "a": a, "b": b,
                "tag_a": ea["schema_tag"] if ea else None,
                "tag_b": eb["schema_tag"] if eb else None,
                **({"error": err} if err else {}),
            })
    return {"n": len(pairs), "hits": hits, "rate": hits / len(pairs), "failures": failures}


def run_suite(complete, conn=None) -> dict:
    t1 = _run_tier(r2_data.TRUE_PAIRS, complete, conn, want_match=True)
    t2 = _run_tier(r2_data.RANDOM_NEGATIVES, complete, conn, want_match=False)
    t3 = _run_tier(r2_data.HARD_NEGATIVES, complete, conn, want_match=False)

    para = [e for e in (_safe_extract(p, complete, conn)[0] for p in r2_data.PARAPHRASES) if e]
    tags = Counter(e["schema_tag"] for e in para if e["schema_tag"] not in ("", "other"))
    majority, majority_n = (tags.most_common(1) or [("", 0)])[0]  # "other" is a non-answer, never stability
    agreement = majority_n / len(r2_data.PARAPHRASES)
    vecs = [structure.skeleton_vector(e["skeleton"]) for e in para]
    dists = [structure.distance(x, y) for x, y in combinations(vecs, 2)]
    mean_dist = sum(dists) / len(dists) if dists else 1.0

    tier1 = {"pass_rate": t1["rate"], "n": t1["n"], "failures": t1["failures"]}
    tier2 = {"false_match_rate": 1 - t2["rate"], "n": t2["n"], "failures": t2["failures"]}
    tier3 = {"false_match_rate": 1 - t3["rate"], "n": t3["n"], "failures": t3["failures"]}
    paraphrase = {"tag_agreement": agreement, "majority_tag": majority,
                  "mean_pairwise_distance": mean_dist, "n_extracted": len(para)}
    passed = (
        tier1["pass_rate"] >= THRESHOLDS["tier1_min"]
        and tier2["false_match_rate"] <= THRESHOLDS["tier2_max"]
        and tier3["false_match_rate"] <= THRESHOLDS["tier3_max"]
        and paraphrase["tag_agreement"] >= THRESHOLDS["paraphrase_min"]
    )
    return {"schema_lib_version": schemalib.SCHEMA_LIB_VERSION, "same_band": structure.SAME_BAND,
            "tag_confirm_band": structure.TAG_CONFIRM_BAND,
            "tier1": tier1, "tier2": tier2, "tier3": tier3, "paraphrase": paraphrase,
            "thresholds": THRESHOLDS, "passed": passed}
