import json
import logging
import uuid
from datetime import datetime, timezone

from . import llm, rerank, retrieve, router, synth, trace, validator, verify
from .config import settings

log = logging.getLogger("rsb.deep")

_BRIDGE_INCOMPLETE = "bridge search didn't complete"

_REPORT_INSTRUCTION = (
    "Write a structured research REPORT in plain prose paragraphs (one aspect per paragraph); "
    "cite the numbered sources inline as [n] immediately after each claim; every factual claim "
    "needs a [n]; no analogies; no conclusions beyond the sources."
)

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


def _bridge_over_evidence(conn, *, query, evidence, deps, user_id, trace_id, emit):
    """Post-report bisociation: ONE structure-mapped bridge attempt over the deep evidence.

    Lane-C posture — attempted, surfaced with its systematicity score, honest note on failure.
    All pieces reused from the turn engine: extract -> route -> reframe -> systematicity ->
    bridge_pass. Latency sits AFTER the report is synthesized, so it never delays the answer.
    """
    emit({"event": "stage", "stage": "deep_bridge", "label": "Mapping structure"})
    bridge = None
    note = None
    with trace.span(conn, trace_id, "deep_bridge", user_id=user_id, inp=query) as box:
        try:
            if not deps.extract:
                box["output"] = {"skipped": "no_extractor"}
                return None, _BRIDGE_INCOMPLETE
            ext = deps.extract(query, conn, user_id)
            if ext is None:
                raise RuntimeError("extraction returned nothing")
            qd = next((c.get("domain") for c in evidence
                       if c.get("domain") not in (None, "web")), None)
            routed = router.route(ext, qd, deps.complete)
            far = routed.get("far") or []
            if not far:
                raise RuntimeError("no far domain")
            reframed = router.reframe(query, ext, [far[0]], deps.complete)
            if not reframed:
                raise RuntimeError("reframe produced nothing")
            frame_cands = retrieve.frame_candidates(reframed, settings.retrieve_k, conn)
            ext2 = deps.extract(reframed[0]["query"], conn, user_id)
            score = router.systematicity(ext["skeleton"], ext2["skeleton"]) if ext2 else 0.0
            bp = synth.bridge_pass(query, "john", ext, far[0], reframed[0]["query"],
                                   evidence, frame_cands, deps.complete, score,
                                   conn=conn, user_id=user_id)
            bridge = bp["bridge"]
            if bridge is None:
                note = _BRIDGE_INCOMPLETE
            box["output"] = {"far_domain": far[0], "systematicity": score,
                             "bridge": bool(bridge)}
        except Exception as e:  # noqa: BLE001 — an incomplete bridge is honest, never fabricated
            log.warning("deep bridge failed: %s", e)
            box["output"] = {"error": str(e)}
            note = _BRIDGE_INCOMPLETE
    if bridge is not None:
        emit({"event": "bridge", "bridge": bridge})
    elif note:
        emit({"event": "bridge_note", "bridge_note": note})
    return bridge, note


def _synthesize_and_persist(conn, *, query, evidence, deps, provider, model,
                            thread_id, user_id, trace_id, rounds, emit):
    """Synthesize a cited report over `evidence` and persist thread+messages.

    Synthesis failure RAISES (never a fabricated report) — the caller (endpoint) maps it to 502.
    Persistence otherwise mirrors turn.run's assistant INSERT shape, with lane='deep'.
    """
    now = datetime.now(timezone.utc).isoformat()
    top = evidence[:settings.deep_synth_k]  # positional cap; rerank-based cap is a seam
    numbered = synth.number_candidates(top, cite_web=True)  # deep mode: every source citable
    emit({"event": "sources", "sources": [
        {"n": c.get("n"), "work_id": c.get("work_id"), "title": c.get("title"),
         "url": c.get("url"), "source": c.get("source")} for c in numbered]})

    emit({"event": "stage", "stage": "deep_synthesize", "label": "Writing the report"})
    src_lines = [f"[{c['n']}] {c.get('title', '')} — {c.get('snippet', '')}" for c in numbered]
    content = (f"QUESTION: {query}\n\nNUMBERED SOURCES:\n" + "\n".join(src_lines)
               + f"\n\n{_REPORT_INSTRUCTION}")
    with trace.span(conn, trace_id, "deep_synthesize", user_id=user_id,
                    inp={"n_sources": len(numbered), "rounds": rounds}) as box:
        prose = deps.complete([{"role": "user", "content": content}], temperature=0.3)
        parsed = synth.parse_grounded(prose, numbered)
        cleaned = validator.clean(parsed, conn=conn, user_id=user_id)
        report, citations = cleaned["grounded"], cleaned["citations"]
        box["output"] = {"n_segments": len(report), "n_citations": len(citations)}

    citation_check = None
    if settings.verify_enabled and citations:
        with trace.span(conn, trace_id, "deep_verify", user_id=user_id) as box:
            citation_check = verify.verify_citations(report, citations, numbered, deps.complete)
            box["output"] = citation_check
        emit({"event": "citation_check", **citation_check})

    bridge, bridge_note = _bridge_over_evidence(
        conn, query=query, evidence=evidence, deps=deps, user_id=user_id,
        trace_id=trace_id, emit=emit)

    if not thread_id:
        thread_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO thread(id,title,mode,provider,model,created_at,user_id) "
            "VALUES(?,?,?,?,?,?,?)",
            (thread_id, query[:60], "john", provider, model, now, user_id))
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,created_at,user_id) VALUES(?,?,?,?,?,?)",
        (str(uuid.uuid4()), thread_id, "user", query, now, user_id))
    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "followups_json,bridge_json,bridge_note,citation_check_json,mode,lane,trace_id,"
        "provider,model,created_at,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None,
         json.dumps({"segments": report, "citations": citations}, default=str),
         json.dumps([]), json.dumps([]),
         json.dumps(bridge, default=str) if bridge else None, bridge_note,
         json.dumps(citation_check, default=str) if citation_check else None,
         "john", "deep", trace_id, provider, model, now, user_id))
    conn.commit()
    emit({"event": "deep_done", "message_id": mid, "n_citations": len(citations)})
    return {"thread_id": thread_id, "message_id": mid, "report": report, "citations": citations,
            "bridge": bridge, "bridge_note": bridge_note, "citation_check": citation_check}


def research(conn, *, query: str, deps, provider: str = "ollama", model: str = "",
             thread_id: str | None = None, user_id: str = "local", emit=None) -> dict:
    """Bounded deep-research loop: search -> read -> reflect -> iterate -> synthesize.

    Budgets (settings.deep_*) are HARD: the loop stops at deep_max_rounds / deep_max_sources no
    matter what the reflect model says. Search/read/reflect loop stays pure evidence, no
    extract/bridge/KG; the bridge attempt happens once, after synthesis (see
    `_bridge_over_evidence`), never inside the loop.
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
