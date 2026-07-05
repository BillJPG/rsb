import logging
import random
import uuid

from . import deep, r3, retrieve, trace

log = logging.getLogger("rsb.r1")


def krippendorff_alpha(units: list[list[float]]) -> float:
    """Interval-metric Krippendorff's alpha over units (each unit = ratings
    from >=2 raters).

    alpha = 1 - Do/De. Do = mean within-unit squared difference (per unit
    normalized by m-1, averaged over all pairable values). De = mean squared
    difference over ALL pairable values (the chance baseline). Perfect
    agreement -> Do=0 -> 1.0; zero total variance -> De=0 -> 1.0.
    Units with <2 ratings are not pairable and are dropped.
    """
    pairable = [[float(x) for x in u if x is not None]
                for u in units if len([x for x in u if x is not None]) >= 2]
    n = sum(len(u) for u in pairable)
    if n == 0:
        return 1.0

    do_num = 0.0
    for u in pairable:
        m = len(u)
        s = sum((u[i] - u[j]) ** 2 for i in range(m) for j in range(m)
                if i != j)
        do_num += s / (m - 1)
    do = do_num / n

    allv = [x for u in pairable for x in u]
    n_all = len(allv)
    de = (sum((allv[i] - allv[j]) ** 2 for i in range(n_all)
             for j in range(n_all) if i != j)
          / (n_all * (n_all - 1)))
    if de == 0:
        return 1.0
    return 1.0 - do / de


def arm_bridge(query: str, deps, conn) -> str:
    """Arm 1: RSB's structural bridge over freshly-retrieved evidence (the real production path)."""
    try:
        evidence = retrieve.blend(query, None, conn)
        bridge, _note = deep._bridge_over_evidence(
            conn, query=query, evidence=evidence, deps=deps, user_id="r1",
            trace_id=trace.new_trace_id(), emit=lambda _e: None)
        return r3._deformat(bridge["claim"]) if bridge else "(no bridge)"
    except Exception as e:  # noqa: BLE001 — one arm failing must not abort a long generate
        log.warning("arm_bridge failed for %r: %s", query, e)
        return "(generation failed)"


def arm_plain(query: str, complete) -> str:
    """Arm 2: plain-LLM analogy — no structure, no routing (r3's baseline prompt)."""
    try:
        text = complete([{"role": "user", "content": r3._ANALOGY_PROMPT.format(q=query)}],
                        temperature=0.7)
        return r3._deformat(text)
    except Exception as e:  # noqa: BLE001
        log.warning("arm_plain failed for %r: %s", query, e)
        return "(generation failed)"


def arm_retrieval(query: str, deps, conn) -> str:
    """Arm 3: raw topical-retrieval baseline (novelty floor) — top-3 title/snippet, no analogy."""
    try:
        cands = deps.retrieve(query, None, conn) or []
        lines = [f"{c.get('title', '')} — {(c.get('snippet') or '')[:160]}" for c in cands[:3]]
        return r3._deformat(". ".join(lines)) or "(no results)"
    except Exception as e:  # noqa: BLE001
        log.warning("arm_retrieval failed for %r: %s", query, e)
        return "(generation failed)"


def generate_items(queries, deps, conn, seed: int = 7) -> list[dict]:
    """One blinded item per (query, arm). Deformatted + shuffled so arms aren't separable."""
    items = []
    for q in queries:
        arm_texts = {
            "bridge": arm_bridge(q, deps, conn),
            "plain": arm_plain(q, deps.complete),
            "retrieval": arm_retrieval(q, deps, conn),
        }
        for arm, text in arm_texts.items():
            items.append({"item_id": str(uuid.uuid4())[:8], "query": q, "text": text,
                          "hidden_arm": arm})
    random.Random(seed).shuffle(items)
    return items


_METRICS = ("surprise", "validity", "usefulness")


def score(items, ratings, *, useful_threshold: float = 4.0,
          surprise_threshold: float = 4.0) -> dict:
    """Comparative scorecard across arms + Krippendorff alpha per metric + surprise-useful rate.

    ratings: {item_id: {rater_id: {surprise, validity, usefulness}}}. Malformed per-rater ratings
    (missing/non-numeric metric) are excluded and reported; unrated items don't count.
    """
    arm_of = {it["item_id"]: it["hidden_arm"] for it in items}
    invalid: list[str] = []
    # per-item mean per metric, and per-metric rater-unit lists for alpha
    item_means: dict[str, dict[str, float]] = {}
    alpha_units: dict[str, list[list[float]]] = {m: [] for m in _METRICS}
    n_rated = 0

    for it in items:
        iid = it["item_id"]
        raters = ratings.get(iid) or {}
        per_metric_vals: dict[str, list[float]] = {m: [] for m in _METRICS}
        counted = False
        for rid, r in raters.items():
            try:
                vals = {m: float(r[m]) for m in _METRICS}
            except (KeyError, TypeError, ValueError):
                invalid.append(f"{iid}:{rid}")
                continue
            counted = True
            for m in _METRICS:
                per_metric_vals[m].append(vals[m])
        if counted:
            n_rated += 1
            item_means[iid] = {m: sum(per_metric_vals[m]) / len(per_metric_vals[m])
                               for m in _METRICS if per_metric_vals[m]}
            for m in _METRICS:
                if len(per_metric_vals[m]) >= 2:
                    alpha_units[m].append(per_metric_vals[m])

    if invalid:
        log.warning("R1 score: %d malformed rating(s) excluded: %s", len(invalid), invalid)

    arms: dict[str, dict] = {}
    su_rate: dict[str, float] = {}
    for arm in ("bridge", "plain", "retrieval"):
        ids = [iid for iid, a in arm_of.items() if a == arm and iid in item_means]
        if not ids:
            continue
        arms[arm] = {m: sum(item_means[i].get(m, 0.0) for i in ids) / len(ids) for m in _METRICS}
        arms[arm]["n"] = len(ids)
        su = sum(1 for i in ids
                 if item_means[i].get("surprise", 0) >= surprise_threshold
                 and item_means[i].get("usefulness", 0) >= useful_threshold)
        su_rate[arm] = su / len(ids)

    alpha = {m: krippendorff_alpha(alpha_units[m]) for m in _METRICS}
    flags = [m for m in _METRICS if alpha[m] < 0.6]
    return {"arms": arms, "alpha": alpha, "flags": flags, "surprise_useful_rate": su_rate,
            "n_rated": n_rated, "invalid": invalid}
