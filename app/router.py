import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed

from . import llm, structure

# B3 professional routing. Operates on schema_tag + canonical skeleton — NEVER raw-text cosine.
# far = topically distant but structurally native. An honest empty route beats a fabricated one.

log = logging.getLogger("rsb.router")

DOMAINS: tuple[str, ...] = (
    "ecology", "epidemiology", "evolutionary-biology", "physics", "thermodynamics",
    "economics", "finance", "computer-science", "control-engineering", "sociology",
    "medicine", "urban-systems",
)

_ROUTE_PROMPT = (
    "A question has this causal STRUCTURE (not topic):\n"
    "schema: {tag}\nskeleton: {skel}\n\n"
    "From EXACTLY this domain list: {domains}\n"
    "Which domains does this structure natively occur in? Split by topical distance from the "
    "question's own domain ({qd}): near = topically close; far = topically distant but the same "
    "structure genuinely lives there. 2-3 each, best first.\n"
    'Return ONLY JSON: {{"near": [...], "far": [...]}}'
)

_REFRAME_PROMPT = (
    "Rewrite this question as a NATIVE question in the domain of {domain}, preserving the causal "
    "structure (schema: {tag}; skeleton: {skel}) and the intent (operator: {op}, goal: {goal}). "
    "Role mapping hints: {roles}. It must read as a question a {domain} researcher would ask — "
    "no reference to the original topic.\n"
    'QUESTION: {q}\nReturn ONLY JSON: {{"query": "..."}}'
)


def _skel_str(skeleton) -> str:
    return " -> ".join(s["relation"] for s in skeleton if s.get("relation") != "OTHER_RELATION")


def route(extraction, query_domain, complete) -> dict:
    prompt = _ROUTE_PROMPT.format(
        tag=extraction["schema_tag"], skel=_skel_str(extraction["skeleton"]),
        domains=", ".join(DOMAINS), qd=query_domain or "unknown")
    try:
        d = llm.extract_json(complete([{"role": "user", "content": prompt}], temperature=0.0))
        near = [x for x in (d.get("near") or []) if x in DOMAINS]
        far = [x for x in (d.get("far") or []) if x in DOMAINS and x != (query_domain or "")]
        dropped = [x for x in (d.get("near") or []) + (d.get("far") or []) if x not in DOMAINS]
        if dropped:
            log.warning("route: dropped unknown domains %s", dropped)
    except Exception as e:  # noqa: BLE001 — honest no-route, surfaced
        log.warning("route failed: %s", e)
        return {"near": [], "far": []}
    if not far and near:  # far-domain quota (spec B3): a ranker must not starve the far slot
        promoted = next((x for x in reversed(near) if x != (query_domain or "")), None)
        if promoted:
            near = [x for x in near if x != promoted]
            far = [promoted]
            log.info("route: far-quota promoted %s", promoted)
        else:
            log.warning("route: far-quota unmet — no promotable domain (near=%s, qd=%s)",
                        near, query_domain)
    return {"near": near, "far": far}


def reframe(query, extraction, domains, complete) -> list[dict]:
    def one(domain):
        prompt = _REFRAME_PROMPT.format(
            domain=domain, tag=extraction["schema_tag"], skel=_skel_str(extraction["skeleton"]),
            op=extraction["operator"], goal=extraction["goal"],
            roles=json.dumps(extraction.get("role_bindings", {})), q=query)
        d = llm.extract_json(complete([{"role": "user", "content": prompt}], temperature=0.3))
        return {"domain": domain, "query": str(d["query"]).strip()}

    out = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(one, d): d for d in domains}
        for f in as_completed(futs):
            try:
                out.append(f.result())
            except Exception as e:  # noqa: BLE001 — partial reframes are fine, log the miss
                log.warning("reframe %s failed: %s", futs[f], e)
    order = {d: i for i, d in enumerate(domains)}
    return sorted(out, key=lambda r: order[r["domain"]])


def systematicity(source_skeleton, target_skeleton) -> float:
    """Spec B3: fraction of connected higher-order relations preserved; isolated matches at 0.5."""
    def parts(skel):
        rels = [s.get("relation", "") for s in (skel or [])]
        # bigrams over the ORIGINAL sequence (skeleton_vector semantics): an unknown middle step
        # breaks adjacency — it must not manufacture a bigram between relations that were never
        # actually next to each other
        bigrams = [(a, b) for a, b in zip(rels, rels[1:])
                   if a in structure._KNOWN and b in structure._KNOWN]
        known = [r for r in rels if r in structure._KNOWN]
        isolated = known if not bigrams else []
        return bigrams, isolated

    sb, si = parts(source_skeleton)
    tb, ti = parts(target_skeleton)
    # broken chain: >=2 known relations yet zero adjacency (unknown steps severed every link).
    # Rule: one 0.5 denominator penalty for the severed adjacency, so a broken source chain can
    # never score 1.0 against an intact target chain — isolated matches keep their half weight.
    broken = not sb and len(si) >= 2
    total = len(sb) + 0.5 * len(si) + (0.5 if broken else 0.0)
    if total == 0:
        return 0.0
    tb_counts = list(tb)
    matched_b = 0
    for b in sb:
        if b in tb_counts:
            matched_b += 1
            tb_counts.remove(b)
    # isolated unigrams only count when the source has no chains at all
    ti_set = list(ti or [s["relation"] for s in (target_skeleton or [])
                         if s.get("relation") in structure._KNOWN])
    matched_i = 0
    for u in si:
        if u in ti_set:
            matched_i += 1
            ti_set.remove(u)
    return (matched_b + 0.5 * matched_i) / total
