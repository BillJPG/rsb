"""Task 6: the ONE two-phase turn engine behind /chat and /chat/stream.

North star of this file (spec F2/B5): the grounded answer must never wait on the slow 27b
extraction or the cross-domain bridge search. So:

  gate → spawn extract worker (off the critical path) → retrieve(+Fix-B) → synthesize (Phase A:
  grounded prose, streamed) → JOIN extract → bridge (Phase B) → kg_write → done.

Phase A (everything up to and including `grounded`) is emitted BEFORE we ever block on the extract
future, so first-token latency is the grounded pass alone. The `extract` trace row is written from
the MAIN thread at join with the worker's own measured latency (honest timing), never from a span
around the join wait. A failed/timed-out extraction degrades to None + an honest bridge_note; it
never fabricates a bridge and never damages the already-emitted grounded output.
"""
import json
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeout
from datetime import datetime, timezone

from . import contextualize, extractor, fixb, gate, kg, rerank, retrieve, router, synth, trace, \
    validator, verify
from .config import settings

log = logging.getLogger("rsb.turn")

_BRIDGE_INCOMPLETE = "bridge search didn't complete"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _run_extract(deps, text: str, user_id: str):
    """One extraction on its OWN connection (deps.thread_conn) — never the main conn. Contained.

    Returns (extraction|None, error|None, elapsed_ms). The worker measures its own latency so the
    trace records the real extraction cost, not the main thread's join wait.
    """
    t0 = time.perf_counter()
    try:
        if not deps.extract:
            return None, None, (time.perf_counter() - t0) * 1000.0
        conn = deps.thread_conn() if deps.thread_conn else None
        try:
            ext = deps.extract(text, conn, user_id)
        finally:
            if conn is not None:  # ownership by construction: we opened it, we close it
                conn.close()
        return ext, None, (time.perf_counter() - t0) * 1000.0
    except Exception as e:  # noqa: BLE001 — a broken extraction degrades to None, never kills the turn
        return None, str(e), (time.perf_counter() - t0) * 1000.0


def _safe_retrieve(retrieve_fn, q: str, k: int, conn) -> list[dict]:
    """Blend convention for fan-out: one sub-query's failure contributes nothing, never raises."""
    try:
        return retrieve_fn(q, k, conn) or []
    except Exception as e:  # noqa: BLE001
        log.warning("retrieve fan-out failed for %r: %s", q, e)
        return []


def _first_domain(cands: list[dict]):
    for c in cands or []:
        d = c.get("domain")
        if d:
            return d
    return None


def run(
    conn,
    *,
    query: str,
    mode: str = "joe",
    provider: str = "ollama",
    model: str = "",
    thread_id: str | None = None,
    user_id: str = "local",
    operator: str | None = None,
    goal: str | None = None,
    opt_in_analogy: bool = False,
    focus_mode: str = "both",
    deps=None,
    emit=None,
) -> dict:
    if deps is None:
        from .pipeline import default_deps
        deps = default_deps(provider, model)
    _emit = emit or (lambda _e: None)

    trace_id = trace.new_trace_id()
    now = _now()
    if not thread_id:
        thread_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO thread(id,title,mode,provider,model,created_at,user_id) VALUES(?,?,?,?,?,?,?)",
            (thread_id, query[:60], mode, provider, model, now, user_id),
        )
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,created_at,user_id) VALUES(?,?,?,?,?,?)",
        (str(uuid.uuid4()), thread_id, "user", query, now, user_id),
    )
    conn.commit()

    # ---- condense: resolve a context-dependent follow-up into a standalone query ------------------
    # Everything downstream runs on `effective_query`; the stored user message stays the RAW query.
    _emit({"event": "stage", "stage": "condense", "label": "Resolving context"})
    history = contextualize.load_history(conn, thread_id, k=3)
    with trace.span(conn, trace_id, "condense", user_id=user_id, inp=query) as box:
        effective_query = contextualize.condense(history, query, deps.complete)
        box["output"] = {"raw": query, "effective": effective_query,
                         "skipped": effective_query == query}

    # ---- gate ------------------------------------------------------------------------------------
    _emit({"event": "stage", "stage": "gate", "label": "Classifying the question"})
    with trace.span(conn, trace_id, "gate", user_id=user_id, inp=effective_query) as box:
        g = gate.classify(conn, effective_query, deps.complete, user_id=user_id)
        box["output"] = g
    lane, gate_operator, conf, query_id = g["lane"], g["operator"], g["confidence"], g.get("query_id")
    _emit({"event": "stage", "stage": "gated", "label": f"Lane {lane} · {gate_operator}",
           "lane": lane, "operator": gate_operator})

    # ---- spawn extract worker (OFF the critical path) --------------------------------------------
    executor = ThreadPoolExecutor(max_workers=1)
    extract_future = executor.submit(_run_extract, deps, effective_query, user_id)

    # ---- decompose (Phase 3): fan-out sub-queries for retrieval breadth (deep lanes only) --------
    sub_queries: list[str] = []
    if lane in ("B", "C") and settings.decompose_enabled and deps.decompose:
        _emit({"event": "stage", "stage": "decompose", "label": "Splitting the question"})
        with trace.span(conn, trace_id, "decompose", user_id=user_id, inp=effective_query) as box:
            try:
                sub_queries = (deps.decompose(effective_query) or [])[:3]
            except Exception as e:  # noqa: BLE001 — degrade-open: proceed single-query
                log.warning("decompose stage failed: %s", e)
            box["output"] = {"sub_queries": sub_queries}

    # ---- retrieve (+ Fix-B for B/C) --------------------------------------------------------------
    _emit({"event": "stage", "stage": "retrieve", "label": "Searching OpenAlex + web"})
    with trace.span(conn, trace_id, "retrieve", user_id=user_id, inp=effective_query) as box:
        queries = [effective_query] + sub_queries
        if len(queries) == 1:
            cands = deps.retrieve(effective_query, settings.retrieve_k, conn)
        else:
            # parallel fan-out; single-conn sharing is safe (see fetch.enrich note). Primary
            # query's results stay first so provider-order signals favor the user's real question.
            with ThreadPoolExecutor(max_workers=min(len(queries), 3)) as ex:
                results = list(ex.map(
                    lambda q: _safe_retrieve(deps.retrieve, q, settings.retrieve_k, conn), queries))
            merged: list[dict] = []
            for r_ in results:
                merged.extend(r_)
            cands = rerank.dedup_by_url(merged)
        fixb_out = None
        if lane in ("B", "C") and settings.fixb_enabled:
            kept, dropped = fixb.relevance_gate(effective_query, gate_operator, cands, deps.complete)
            cands = kept
            fixb_out = {"kept": len(kept), "dropped": len(dropped)}
        box["output"] = {"n_candidates": len(cands),
                         "work_ids": [c.get("work_id") for c in cands if c.get("work_id")],
                         "fixb": fixb_out,
                         # B5 regenerate seam (Task 7): the full candidate set, so regenerate-in-
                         # other-mode can rebuild the grounded pass without a second retrieval call.
                         "candidates": cands}

    # ---- Option C focus-mode filter: shape the candidate set to the requested lens -------------
    if focus_mode == "web":
        cands = [c for c in cands if c.get("source") == "web"]
    elif focus_mode == "academic":
        cands = [c for c in cands if c.get("work_id")]
    elif focus_mode != "both":
        log.warning("turn: unrecognized focus_mode %r — treating as 'both'", focus_mode)
    cite_web = focus_mode == "web"

    ng = sum(1 for c in cands if c.get("work_id"))
    _emit({"event": "stage", "stage": "retrieved", "label": f"{len(cands)} sources · {ng} grounded",
           "n": len(cands)})

    # ---- fetch (Phase 2): replace top candidates' snippets with best full-text span ------------
    # Lane A = plain lookup on a tight first-token budget (§8) — enrich only where the deeper
    # lanes' answers benefit; mirrors the Fix-B lane gate.
    if lane in ("B", "C") and settings.fetch_enabled and deps.enrich and cands:
        _emit({"event": "stage", "stage": "fetch", "label": "Reading sources"})
        with trace.span(conn, trace_id, "fetch", user_id=user_id, inp=effective_query) as box:
            try:
                cands = deps.enrich(effective_query, cands, conn)
            except Exception as e:  # noqa: BLE001 — degrade to un-enriched snippets
                log.warning("fetch stage failed: %s", e)
            box["output"] = {"n_enriched": sum(1 for c in cands if c.get("enriched"))}

    # ---- rerank (the RAG middle): RRF(dense+provider) + optional cross-encoder -> top rerank_k --
    if settings.rerank_enabled and deps.rerank and cands:
        _emit({"event": "stage", "stage": "rerank", "label": "Ranking sources"})
        with trace.span(conn, trace_id, "rerank", user_id=user_id, inp=effective_query) as box:
            try:
                cands = deps.rerank(effective_query, cands, conn)
            except Exception as e:  # noqa: BLE001 — degrade open, never kill the turn
                log.warning("rerank stage failed: %s", e)
            box["output"] = {"n_out": len(cands),
                             "order": [c.get("work_id") or c.get("url") for c in cands]}

    numbered = synth.number_candidates(cands, cite_web=cite_web)
    _emit({"event": "sources", "sources": [
        {"n": c.get("n"), "work_id": c.get("work_id"), "title": c.get("title"),
         "url": c.get("url"), "domain": c.get("domain"), "source": c.get("source"),
         "year": c.get("year"), "conditioning": c.get("conditioning")}
        for c in numbered]})

    # ---- synthesize: PHASE A (grounded prose, streamed) ------------------------------------------
    who = "Joe Sharp" if mode == "joe" else "John Stonk"
    _emit({"event": "stage", "stage": "synthesize", "label": f"{who} is synthesizing"})
    messages = synth.build_grounded_messages(effective_query, numbered, cite_web=cite_web)
    usage: dict = {}
    with trace.span(conn, trace_id, "synthesize", user_id=user_id,
                    inp={"query": effective_query, "mode": mode}) as box:
        streamed = bool(deps.stream and emit)
        if streamed:
            parts = []
            for chunk in deps.stream(messages, temperature=0.3, usage_out=usage):
                parts.append(chunk)
                _emit({"event": "token", "text": chunk})
            prose = "".join(parts)
        else:
            prose = deps.complete(messages, temperature=0.3)
        parsed = synth.parse_grounded(prose, numbered)
        cleaned = validator.clean(parsed, conn=conn, user_id=user_id)
        grounded = cleaned["grounded"]
        citations = cleaned["citations"]
        box["output"] = {"n_segments": len(grounded), "n_citations": len(citations),
                         "streamed": streamed}
        box["tokens_in"] = usage.get("tokens_in")
        box["tokens_out"] = usage.get("tokens_out")
    _emit({"event": "grounded", "segments": grounded, "citations": citations})

    # ---- verify (Phase 5): advisory faithfulness check — AFTER grounded is out, never blocks -----
    citation_check = None
    if settings.verify_enabled and citations:
        _emit({"event": "stage", "stage": "verify", "label": "Checking citations"})
        with trace.span(conn, trace_id, "verify", user_id=user_id) as box:
            citation_check = verify.verify_citations(grounded, citations, numbered, deps.complete)
            box["output"] = citation_check
        _emit({"event": "citation_check", **citation_check})

    # ---- JOIN extract (Phase A is already out the door) ------------------------------------------
    _emit({"event": "stage", "stage": "extract", "label": "Extracting structure"})
    try:
        extraction, extract_err, extract_ms = extract_future.result(
            timeout=settings.extract_join_timeout)
    except FuturesTimeout:
        extraction, extract_err = None, "extraction join timed out"
        extract_ms = settings.extract_join_timeout * 1000.0
    finally:
        executor.shutdown(wait=False)

    if extract_err:
        ext_out = {"error": extract_err}
    elif extraction is None:
        ext_out = {"skipped": True}
    else:
        # role_bindings included (Task 7): the bridge pass needs schema_tag/skeleton/role_bindings/
        # operator/goal to reconstruct `extraction` from the trace alone during regenerate.
        ext_out = {k: extraction[k] for k in
                  ("schema_tag", "skeleton", "role_bindings", "operator", "goal", "confidence")}
    # written from the MAIN thread with the WORKER's measured latency (not a join-wait span)
    trace.record(conn, trace_id, "extract", user_id=user_id, input_digest=trace.digest(effective_query),
                 output=ext_out, model=f"{settings.extract_provider}:{settings.extract_model}",
                 latency_ms=extract_ms)

    # precedence + disagreement + goal override + clarify — identical to the old extract node
    final_operator = gate_operator
    if extraction:
        if goal:
            extraction = {**extraction, "goal": goal}          # user's chip answer wins
        if operator:
            final_operator = operator                          # user said so — beats both, logs nothing
        elif extraction["operator"] != gate_operator:
            conn.execute(
                "INSERT INTO operator_disagreement_log(id,user_id,query_id,gate_op,extractor_op,ts) "
                "VALUES(?,?,?,?,?,?)",
                (str(uuid.uuid4()), user_id, query_id, gate_operator, extraction["operator"], _now()),
            )
            conn.commit()
            final_operator = extraction["operator"]            # spec B1: extractor wins + log
        _emit({"event": "stage", "stage": "extracted",
               "label": f"{extraction['schema_tag']} · {final_operator}"})
    else:
        _emit({"event": "stage", "stage": "extracted", "label": "extraction failed — using gate read"})

    # ---- bridge: PHASE B (lanes B/C, or A with opt-in) -------------------------------------------
    bridge = None
    bridge_note = None
    ungrounded: list[dict] = []
    tq = None
    followups = None

    attempt_bridge = lane in ("B", "C") or (lane == "A" and opt_in_analogy)
    gated = lane == "B"                                        # only B is systematicity-gated
    note_on_fail = lane == "C" or (lane == "A" and opt_in_analogy)

    if attempt_bridge:
        with trace.span(conn, trace_id, "bridge", user_id=user_id, inp=effective_query) as box:
            if extraction is None:
                box["output"] = {"skipped": "no_extraction"}
                if note_on_fail:
                    bridge_note = _BRIDGE_INCOMPLETE
            else:
                try:
                    query_domain = _first_domain(cands)
                    routed = router.route(extraction, query_domain, deps.complete)
                    far = routed.get("far") or []
                    if not far:
                        raise RuntimeError("no far domain")
                    far_domain = far[0]
                    reframed = router.reframe(effective_query, extraction, [far_domain], deps.complete)
                    if not reframed:
                        raise RuntimeError("reframe produced nothing")
                    reframed_query = reframed[0]["query"]
                    frame_cands = retrieve.frame_candidates(reframed, settings.retrieve_k, conn)
                    # systematicity: ONE extra extraction on the reframe, same worker pattern
                    ex2 = ThreadPoolExecutor(max_workers=1)
                    try:
                        target_ext, _, _ = ex2.submit(
                            _run_extract, deps, reframed_query, user_id).result(
                            timeout=settings.extract_join_timeout)
                    finally:
                        ex2.shutdown(wait=False)
                    score = (router.systematicity(extraction["skeleton"], target_ext["skeleton"])
                             if target_ext else 0.0)

                    if gated and score < settings.systematicity_threshold:
                        # Lane B garnish gate: below threshold → dropped (logged), never surfaced
                        log.info("bridge: lane B dropped, systematicity %.2f < %.2f",
                                 score, settings.systematicity_threshold)
                        box["output"] = {"far_domain": far_domain, "systematicity": score,
                                         "dropped": True}
                    else:
                        # conn/user_id flow INTO bridge_pass so its internal validator cleans write
                        # the citation_integrity_log audit rows — one clean, with audit.
                        bp = synth.bridge_pass(effective_query, mode, extraction, far_domain,
                                               reframed_query, cands, frame_cands, deps.complete,
                                               score, conn=conn, user_id=user_id)
                        bridge, ungrounded = bp["bridge"], bp["ungrounded"]
                        tq, followups = bp["trailing_question"], bp["related_followups"]
                        if bridge is None and note_on_fail:
                            bridge_note = _BRIDGE_INCOMPLETE
                        # reframed_query + frame_cands included (Task 7): regenerate reuses these
                        # routing artifacts verbatim so it never re-calls router.route/reframe or
                        # retrieve.frame_candidates — only bridge_pass (the LLM synthesis) re-runs.
                        box["output"] = {"far_domain": far_domain, "systematicity": score,
                                         "bridge": bool(bridge), "reframed_query": reframed_query,
                                         "frame_cands": frame_cands}
                except Exception as e:  # noqa: BLE001 — an incomplete bridge is honest, never fabricated
                    log.warning("bridge phase failed: %s", e)
                    box["output"] = {"error": str(e)}
                    if note_on_fail:
                        bridge_note = _BRIDGE_INCOMPLETE

    # termination + follow-ups: from the bridge pass when it ran, else the code-forced fallback
    # (Joe always ends on a question; John delivers). Same single-source-of-truth as bridge_pass.
    if followups is None:
        tq = synth._JOE_FALLBACK_TQ if mode == "joe" else None
        followups = list(synth._GENERIC_FOLLOWUPS)

    if bridge is not None:
        _emit({"event": "bridge", "bridge": bridge})
    elif bridge_note:
        _emit({"event": "bridge_note", "bridge_note": bridge_note})
    _emit({"event": "termination", "mode": mode, "trailing_question": tq})
    _emit({"event": "followups", "related_followups": followups})

    # ---- kg_write (with extraction) --------------------------------------------------------------
    with trace.span(conn, trace_id, "kg_write", user_id=user_id) as box:
        kg_grounded = [{"work_id": c.get("work_id"), "text": c.get("title") or ""} for c in citations]
        topic_id = kg.write_turn(conn, thread_id, effective_query, kg_grounded, cands,
                                 user_id=user_id, extraction=extraction)
        box["output"] = {"topic_id": topic_id}

    # ---- persist the assistant message (new grounded_json shape) ---------------------------------
    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,bridge_json,"
        "followups_json,bridge_note,trailing_question,mode,lane,operator,confidence,trace_id,"
        "provider,model,created_at,user_id,citation_check_json) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None,
         json.dumps({"segments": grounded, "citations": citations}, default=str),
         json.dumps(ungrounded, default=str),
         json.dumps(bridge, default=str) if bridge else None,
         json.dumps(followups, default=str),
         bridge_note,
         tq, mode, lane, final_operator, conf, trace_id, provider, model, _now(), user_id,
         json.dumps(citation_check, default=str) if citation_check else None),
    )
    conn.commit()

    # extraction summary + clarify seam
    ext_summary = None
    clarify = None
    if extraction:
        ext_summary = {"schema_tag": extraction["schema_tag"], "operator": final_operator,
                       "goal": extraction["goal"]}
        cc = extraction.get("confidence") or {}
        if (cc.get("operator", 1.0) < settings.clarify_conf_threshold
                or cc.get("goal", 1.0) < settings.clarify_conf_threshold):
            clarify = {"operator_options": list(extractor.OPERATORS),
                       "goal_options": list(extractor.GOALS)}
    analogy_opt_in = lane == "A" and not opt_in_analogy

    result = {
        "thread_id": thread_id,
        "message_id": mid,
        "mode": mode,
        "lane": lane,
        "operator": final_operator,
        "confidence": conf,
        "grounded": grounded,
        "citations": citations,
        "ungrounded": ungrounded,
        "bridge": bridge,
        "bridge_note": bridge_note,
        "trailing_question": tq,
        "related_followups": followups,
        "graph": kg.get_graph(conn, thread_id),
        "trace_id": trace_id,
        "extraction": ext_summary,
        "clarify": clarify,
        "analogy_opt_in": analogy_opt_in,
    }
    _emit({"event": "done", "payload": result})
    return result


def default_deps(provider: str, model: str):
    """pipeline.default_deps indirection — the import stays deferred (pipeline imports turn, so a
    module-level import would be circular) while giving regenerate a module-level seam tests can
    monkeypatch to observe WHICH provider/model the caller path builds deps for."""
    from . import pipeline
    return pipeline.default_deps(provider, model)


def regenerate(conn, *, message_id: str, mode: str, user_id: str = "local", deps=None) -> dict:
    """Task 7 (spec B11): re-render an existing turn in the OTHER mode from cached trace state.

    Loads the target assistant message -> trace_id, then rebuilds `extraction` and the retrieval
    candidate set purely from the `extract`/`retrieve` trace spans (Task 7 extended both to carry
    everything needed). Only the LLM synthesis re-runs: the grounded pass (Phase A) and, if the
    original turn produced a reusable bridge attempt, the bridge pass (Phase B) — reusing its cached
    far_domain/reframed_query/frame_cands/systematicity rather than re-routing. `deps.retrieve` and
    `deps.extract` are NEVER called here — there is nothing left for them to do; a caller that wires
    poisoned stubs for them structurally proves that by construction.

    When `deps` is omitted (the real /chat/regenerate path), deps are built from the ORIGINAL
    row's provider/model — the new message row stamps those as what produced it, so silently
    regenerating on the system default would be a lie.

    Raises ValueError (-> 404 at the endpoint) when the message, its trace, or the required cached
    stages don't exist.
    """
    row = conn.execute(
        "SELECT thread_id, trace_id, lane, operator, confidence, provider, model, created_at "
        "FROM message WHERE id=? AND role='assistant'",
        (message_id,),
    ).fetchone()
    if row is None:
        raise ValueError(f"assistant message not found: {message_id}")
    thread_id, trace_id = row["thread_id"], row["trace_id"]
    if not trace_id:
        raise ValueError(f"message has no trace to regenerate from: {message_id}")

    if deps is None:
        deps = default_deps(row["provider"] or settings.default_provider,
                            row["model"] or settings.default_model)

    # the query text lives on the preceding user turn (assistant rows store split fields, not
    # `content`) — nearest user message at-or-before this assistant message in the same thread.
    qrow = conn.execute(
        "SELECT content FROM message WHERE thread_id=? AND role='user' AND created_at<=? "
        "ORDER BY created_at DESC LIMIT 1",
        (thread_id, row["created_at"]),
    ).fetchone()
    if qrow is None or not qrow["content"]:
        raise ValueError(f"no source query found for message: {message_id}")
    query = qrow["content"]

    stages = {s["stage"]: s for s in trace.get_trace(conn, trace_id)}

    # A condensed turn cached its retrieval/extraction under the EFFECTIVE query — regenerate must
    # re-synthesize on that same text, not the raw follow-up on the user row. Older traces (no
    # condense span) fall back to the raw text unchanged.
    condense_stage = stages.get("condense")
    if condense_stage is not None:
        eff = (condense_stage["output"] or {}).get("effective")
        if eff:
            query = eff

    retrieve_stage = stages.get("retrieve")
    extract_stage = stages.get("extract")
    if retrieve_stage is None or extract_stage is None:
        raise ValueError(f"trace missing retrieve/extract stages for message: {message_id}")

    cands = (retrieve_stage["output"] or {}).get("candidates")
    if cands is None:
        raise ValueError(f"retrieve trace has no cached candidates for message: {message_id}")

    ext_out = extract_stage["output"] or {}
    extraction = None
    if all(k in ext_out for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")):
        extraction = {k: ext_out[k] for k in
                      ("schema_tag", "skeleton", "role_bindings", "operator", "goal")}
        extraction["confidence"] = ext_out.get("confidence") or {}

    # ---- synthesize: PHASE A, re-run fresh (non-streaming — regenerate is a full re-render) -------
    numbered = synth.number_candidates(cands)
    messages = synth.build_grounded_messages(query, numbered)
    prose = deps.complete(messages, temperature=0.3)
    parsed = synth.parse_grounded(prose, numbered)
    cleaned = validator.clean(parsed, conn=conn, user_id=user_id)   # integrity still enforced
    grounded = cleaned["grounded"]
    citations = cleaned["citations"]

    # ---- bridge: PHASE B, reusing cached routing artifacts (NO router.route/reframe, NO retrieval) -
    bridge = None
    bridge_note = None
    ungrounded: list[dict] = []
    tq = None
    followups = None

    lane = row["lane"]
    bridge_stage = stages.get("bridge")
    b_out = (bridge_stage["output"] or {}) if bridge_stage is not None else {}
    # per-lane note gate, mirroring run() exactly: C always notes on failure; lane A only when the
    # original opted in — inferred from the bridge span existing at all (run() only enters that
    # span on B/C or an opted-in A); B is a garnish and always fails SILENTLY.
    note_on_fail = lane == "C" or (lane == "A" and bridge_stage is not None)
    # "attempted" = the original actually produced a bridge outcome (not an error, not a lane-B
    # systematicity drop) — the analogy_opt_in re-offer key: delivered once, don't re-offer.
    bridge_attempted = bridge_stage is not None and "error" not in b_out and not b_out.get("dropped")

    far_domain = b_out.get("far_domain")
    reframed_query = b_out.get("reframed_query")
    frame_cands = b_out.get("frame_cands")
    # only reusable when the original bridge stage actually reached synth.bridge_pass (not a
    # lane-B systematicity drop, an extraction skip, a routing exception, or a pre-Task-7 trace) —
    # those cached "no attempt" outcomes are structural to the query, not the mode.
    reusable = bool(far_domain) and reframed_query is not None and frame_cands is not None

    if reusable and extraction is not None:
        score = b_out.get("systematicity", 0.0)
        bp = synth.bridge_pass(query, mode, extraction, far_domain, reframed_query,
                               cands, frame_cands, deps.complete, score,
                               conn=conn, user_id=user_id)
        bridge, ungrounded = bp["bridge"], bp["ungrounded"]
        tq, followups = bp["trailing_question"], bp["related_followups"]
        if bridge is None and note_on_fail:
            bridge_note = _BRIDGE_INCOMPLETE
    elif bridge_stage is not None and note_on_fail:
        # the original attempted a bridge for a lane that owes the user honesty (C / opted-in A)
        # but left nothing reusable (error, extraction skip, old trace) — same incomplete note
        # run() gave it, never a fabricated bridge.
        bridge_note = _BRIDGE_INCOMPLETE

    # termination + follow-ups fallback — identical rule to run()'s no-bridge path.
    if followups is None:
        tq = synth._JOE_FALLBACK_TQ if mode == "joe" else None
        followups = list(synth._GENERIC_FOLLOWUPS)

    # ---- persist the new assistant message: SAME thread_id + trace_id, requested mode -------------
    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,bridge_json,"
        "followups_json,bridge_note,trailing_question,mode,lane,operator,confidence,trace_id,"
        "provider,model,created_at,user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None,
         json.dumps({"segments": grounded, "citations": citations}, default=str),
         json.dumps(ungrounded, default=str),
         json.dumps(bridge, default=str) if bridge else None,
         json.dumps(followups, default=str),
         bridge_note,
         tq, mode, row["lane"], row["operator"], row["confidence"], trace_id,
         row["provider"], row["model"], _now(), user_id),
    )
    conn.commit()

    ext_summary = None
    clarify = None
    if extraction:
        ext_summary = {"schema_tag": extraction["schema_tag"], "operator": row["operator"],
                       "goal": extraction["goal"]}
        cc = extraction.get("confidence") or {}
        if (cc.get("operator", 1.0) < settings.clarify_conf_threshold
                or cc.get("goal", 1.0) < settings.clarify_conf_threshold):
            clarify = {"operator_options": list(extractor.OPERATORS),
                       "goal_options": list(extractor.GOALS)}

    return {
        "thread_id": thread_id,
        "message_id": mid,
        "mode": mode,
        "lane": row["lane"],
        "operator": row["operator"],
        "confidence": row["confidence"],
        "grounded": grounded,
        "citations": citations,
        "ungrounded": ungrounded,
        "bridge": bridge,
        "bridge_note": bridge_note,
        "trailing_question": tq,
        "related_followups": followups,
        "graph": kg.get_graph(conn, thread_id),
        "trace_id": trace_id,
        "extraction": ext_summary,
        "clarify": clarify,
        # an opted-in lane-A original already delivered its analogy — don't re-offer the chip.
        "analogy_opt_in": lane == "A" and not bridge_attempted,
    }
