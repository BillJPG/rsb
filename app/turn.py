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

from . import extractor, fixb, gate, kg, retrieve, router, synth, trace, validator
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
        ext = deps.extract(text, conn, user_id)
        return ext, None, (time.perf_counter() - t0) * 1000.0
    except Exception as e:  # noqa: BLE001 — a broken extraction degrades to None, never kills the turn
        return None, str(e), (time.perf_counter() - t0) * 1000.0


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

    # ---- gate ------------------------------------------------------------------------------------
    _emit({"event": "stage", "stage": "gate", "label": "Classifying the question"})
    with trace.span(conn, trace_id, "gate", user_id=user_id, inp=query) as box:
        g = gate.classify(conn, query, deps.complete, user_id=user_id)
        box["output"] = g
    lane, gate_operator, conf, query_id = g["lane"], g["operator"], g["confidence"], g.get("query_id")
    _emit({"event": "stage", "stage": "gated", "label": f"Lane {lane} · {gate_operator}",
           "lane": lane, "operator": gate_operator})

    # ---- spawn extract worker (OFF the critical path) --------------------------------------------
    executor = ThreadPoolExecutor(max_workers=1)
    extract_future = executor.submit(_run_extract, deps, query, user_id)

    # ---- retrieve (+ Fix-B for B/C) --------------------------------------------------------------
    _emit({"event": "stage", "stage": "retrieve", "label": "Searching OpenAlex + web"})
    with trace.span(conn, trace_id, "retrieve", user_id=user_id, inp=query) as box:
        cands = deps.retrieve(query, settings.retrieve_k, conn)
        fixb_out = None
        if lane in ("B", "C") and settings.fixb_enabled:
            kept, dropped = fixb.relevance_gate(query, gate_operator, cands, deps.complete)
            cands = kept
            fixb_out = {"kept": len(kept), "dropped": len(dropped)}
        box["output"] = {"n_candidates": len(cands),
                         "work_ids": [c.get("work_id") for c in cands if c.get("work_id")],
                         "fixb": fixb_out}
    ng = sum(1 for c in cands if c.get("work_id"))
    _emit({"event": "stage", "stage": "retrieved", "label": f"{len(cands)} sources · {ng} grounded",
           "n": len(cands)})

    numbered = synth.number_candidates(cands)
    _emit({"event": "sources", "sources": [
        {"n": c.get("n"), "work_id": c.get("work_id"), "title": c.get("title"),
         "url": c.get("url"), "domain": c.get("domain"), "source": c.get("source")}
        for c in numbered]})

    # ---- synthesize: PHASE A (grounded prose, streamed) ------------------------------------------
    who = "Joe Sharp" if mode == "joe" else "John Stonk"
    _emit({"event": "stage", "stage": "synthesize", "label": f"{who} is synthesizing"})
    messages = synth.build_grounded_messages(query, numbered)
    usage: dict = {}
    with trace.span(conn, trace_id, "synthesize", user_id=user_id,
                    inp={"query": query, "mode": mode}) as box:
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
        ext_out = {k: extraction[k] for k in ("schema_tag", "skeleton", "operator", "goal", "confidence")}
    # written from the MAIN thread with the WORKER's measured latency (not a join-wait span)
    trace.record(conn, trace_id, "extract", user_id=user_id, input_digest=trace.digest(query),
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
        with trace.span(conn, trace_id, "bridge", user_id=user_id, inp=query) as box:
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
                    reframed = router.reframe(query, extraction, [far_domain], deps.complete)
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
                        bp = synth.bridge_pass(query, mode, extraction, far_domain, reframed_query,
                                               cands, frame_cands, deps.complete, score)
                        bridge, ungrounded = bp["bridge"], bp["ungrounded"]
                        tq, followups = bp["trailing_question"], bp["related_followups"]
                        # carry-in #2: re-run the ungrounded list + bridge claim through the
                        # validator WITH a conn so integrity violations get LOGGED (bridge_pass's
                        # internal clean has no conn, so it can't write the audit rows).
                        valid_ns = {c.get("n") for c in citations}
                        audit_items = list(ungrounded)
                        if bridge:
                            audit_items = audit_items + [{"text": bridge["claim"], "kind": bridge["kind"]}]
                        validator.clean_ungrounded(audit_items, valid_ns, conn=conn, user_id=user_id)
                        if bridge is None and note_on_fail:
                            bridge_note = _BRIDGE_INCOMPLETE
                        box["output"] = {"far_domain": far_domain, "systematicity": score,
                                         "bridge": bool(bridge)}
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
        topic_id = kg.write_turn(conn, thread_id, query, kg_grounded, cands,
                                 user_id=user_id, extraction=extraction)
        box["output"] = {"topic_id": topic_id}

    # ---- persist the assistant message (new grounded_json shape) ---------------------------------
    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,trace_id,provider,model,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None,
         json.dumps({"segments": grounded, "citations": citations}, default=str),
         json.dumps(ungrounded, default=str),
         tq, mode, lane, final_operator, conf, trace_id, provider, model, _now(), user_id),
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
