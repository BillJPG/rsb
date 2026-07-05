import logging

from . import llm, rerank, trace
from .config import settings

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


def _evidence_lines(evidence: list[dict]) -> list[str]:
    return [f"- {c.get('title', '')} — {(c.get('snippet') or '')[:200]}" for c in evidence]


def _search_round(deps, queries: list[str], conn) -> list[dict]:
    """Fan retrieve over this round's queries; one query's failure contributes nothing."""
    out: list[dict] = []
    for q in queries:
        try:
            out.extend(deps.retrieve(q, settings.retrieve_k, conn) or [])
        except Exception as e:  # noqa: BLE001 — blend convention
            log.warning("deep search failed for %r: %s", q, e)
    return out


def _synthesize_and_persist(conn, *, query, evidence, deps, provider, model,
                            thread_id, user_id, trace_id, rounds, emit):
    """Task 3 fills this in. Loop-testable stub: report/citations empty, ids None."""
    return {"thread_id": thread_id, "message_id": None, "report": [], "citations": []}


def research(conn, *, query: str, deps, provider: str = "ollama", model: str = "",
             thread_id: str | None = None, user_id: str = "local", emit=None) -> dict:
    """Bounded deep-research loop: search -> read -> reflect -> iterate -> synthesize.

    Budgets (settings.deep_*) are HARD: the loop stops at deep_max_rounds / deep_max_sources no
    matter what the reflect model says. Pure evidence + cited report — no extract/bridge/KG here.
    """
    _emit = emit or (lambda _e: None)
    trace_id = trace.new_trace_id()

    evidence: list[dict] = []
    queries = [query]
    if deps.decompose:
        try:
            queries += (deps.decompose(query) or [])[:3]
        except Exception as e:  # noqa: BLE001
            log.warning("deep plan decompose failed: %s", e)

    rounds = 0
    while rounds < settings.deep_max_rounds:
        rounds += 1
        _emit({"event": "stage", "stage": "deep_search", "label": f"Round {rounds}: searching",
               "round": rounds, "queries": queries})
        with trace.span(conn, trace_id, f"deep_search_r{rounds}", user_id=user_id,
                        inp={"queries": queries}) as box:
            new = _search_round(deps, queries, conn)
            merged = rerank.dedup_by_url(evidence + new)
            added = merged[len(evidence):]
            evidence = merged[:settings.deep_max_sources]
            box["output"] = {"n_new": len(added), "n_evidence": len(evidence)}

        if added and deps.enrich:
            _emit({"event": "stage", "stage": "deep_read", "label": f"Round {rounds}: reading"})
            with trace.span(conn, trace_id, f"deep_read_r{rounds}", user_id=user_id) as box:
                try:
                    enriched = deps.enrich(query, added, conn)
                    by_url = {c["url"]: c for c in enriched if c.get("url")}
                    evidence = [by_url.get(c["url"], c) if c.get("url") else c
                                for c in evidence]
                except Exception as e:  # noqa: BLE001 — un-enriched snippets are honest
                    log.warning("deep read failed: %s", e)
                box["output"] = {"n_enriched": sum(1 for c in evidence if c.get("enriched"))}

        if len(evidence) >= settings.deep_max_sources or rounds >= settings.deep_max_rounds:
            break

        _emit({"event": "stage", "stage": "deep_reflect", "label": f"Round {rounds}: reflecting"})
        with trace.span(conn, trace_id, f"deep_reflect_r{rounds}", user_id=user_id) as box:
            verdict = reflect(query, _evidence_lines(evidence), deps.complete)
            box["output"] = verdict
        if verdict["sufficient"] or not verdict["new_queries"]:
            break
        queries = verdict["new_queries"]

    result = _synthesize_and_persist(
        conn, query=query, evidence=evidence, deps=deps, provider=provider, model=model,
        thread_id=thread_id, user_id=user_id, trace_id=trace_id, rounds=rounds, emit=_emit)
    result.update({"rounds": rounds, "n_sources": len(evidence), "trace_id": trace_id})
    return result
