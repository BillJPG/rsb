import json
import uuid
from datetime import datetime, timezone

import httpx

from . import extractor, gate, kg, synth, trace
from .config import settings
from .pipeline import default_deps

# SSE streaming of a turn. The answer is a structured card (grounded/ungrounded/question), so we don't
# stream half-parsed JSON — we stream the PIPELINE as it runs (classify → search → synthesize) then
# deliver the finished card in a `done` event. That kills the "is it frozen?" wait without showing the
# user raw JSON tokens. ponytail: reuses the same node fns as pipeline.run_turn; only orchestration differs.


def _sse(event: str, **data) -> str:
    return f"data: {json.dumps({'event': event, **data})}\n\n"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def stream_turn(conn, *, query, mode, provider, model, thread_id=None, deps=None, user_id="local",
                operator=None, goal=None, opt_in_analogy=False):
    deps = deps or default_deps(provider, model)
    complete = deps.complete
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

    yield _sse("stage", stage="gate", label="Classifying the question")
    with trace.span(conn, trace_id, "gate", user_id=user_id, inp=query) as box:
        g = gate.classify(conn, query, complete, user_id=user_id)
        box["output"] = g
    yield _sse("stage", stage="gated", label=f"Lane {g['lane']} · {g['operator']}",
               lane=g["lane"], operator=g["operator"])

    yield _sse("stage", stage="extract", label="Extracting structure")
    extraction = None
    final_operator = g["operator"]
    with trace.span(conn, trace_id, "extract", user_id=user_id, inp=query,
                    model=f"{settings.extract_provider}:{settings.extract_model}") as box:
        try:
            extraction = deps.extract(query, conn, user_id) if deps.extract else None
        except (ValueError, httpx.HTTPError) as e:
            box["output"] = {"error": str(e)}
        else:
            if extraction is None:
                box["output"] = {"skipped": True}
            else:
                box["output"] = {k: extraction[k]
                                 for k in ("schema_tag", "skeleton", "operator", "goal", "confidence")}
    if extraction:
        if goal:
            extraction = {**extraction, "goal": goal}  # user's chip answer wins
        if operator:
            final_operator = operator                  # user said so — beats both, logs nothing
        elif extraction["operator"] != g["operator"]:
            conn.execute(
                "INSERT INTO operator_disagreement_log(id,user_id,query_id,gate_op,extractor_op,ts) "
                "VALUES(?,?,?,?,?,?)",
                (str(uuid.uuid4()), user_id, g.get("query_id"), g["operator"],
                 extraction["operator"], _now()),
            )
            conn.commit()
            final_operator = extraction["operator"]     # spec B1: extractor wins + log
        yield _sse("stage", stage="extracted",
                   label=f"{extraction['schema_tag']} · {final_operator}")
    else:
        yield _sse("stage", stage="extracted", label="extraction failed — using gate read")

    yield _sse("stage", stage="retrieve", label="Searching OpenAlex + web")
    with trace.span(conn, trace_id, "retrieve", user_id=user_id, inp=query) as box:
        cands = deps.retrieve(query, settings.retrieve_k, conn)
        box["output"] = {"n_candidates": len(cands),
                         "work_ids": [c.get("work_id") for c in cands if c.get("work_id")]}
    ng = sum(1 for c in cands if c.get("work_id"))
    yield _sse("stage", stage="retrieved", label=f"{len(cands)} sources · {ng} grounded", n=len(cands))

    who = "Joe Sharp" if mode == "joe" else "John Stonk"
    yield _sse("stage", stage="synthesize", label=f"{who} is synthesizing")
    with trace.span(conn, trace_id, "synthesize", user_id=user_id, inp={"query": query, "mode": mode}) as box:
        # Lane A suppresses analogies unless user opted in
        allow_analogy = not (g["lane"] == "A" and not opt_in_analogy)
        out = synth.synthesize(query, mode, cands, complete, allow_analogy=allow_analogy)
        box["output"] = {"n_grounded": len(out["grounded"]), "n_ungrounded": len(out["ungrounded"]),
                         "trailing_question": out["trailing_question"], "allow_analogy": allow_analogy}

    with trace.span(conn, trace_id, "kg_write", user_id=user_id) as box:
        topic_id = kg.write_turn(conn, thread_id, query, out["grounded"], cands, user_id=user_id,
                                 extraction=extraction)
        box["output"] = {"topic_id": topic_id}

    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,trace_id,provider,model,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None, json.dumps(out["grounded"]), json.dumps(out["ungrounded"]),
         out["trailing_question"], mode, g["lane"], final_operator, g["confidence"], trace_id, provider, model,
         _now(), user_id),
    )
    conn.commit()

    clarify = None
    ext_summary = None
    if extraction:
        ext_summary = {"schema_tag": extraction["schema_tag"], "operator": final_operator,
                       "goal": extraction["goal"]}
        cc = extraction["confidence"]
        if (cc["operator"] < settings.clarify_conf_threshold
                or cc["goal"] < settings.clarify_conf_threshold):
            clarify = {"operator_options": list(extractor.OPERATORS),
                       "goal_options": list(extractor.GOALS)}
    analogy_opt_in = g["lane"] == "A" and not opt_in_analogy

    yield _sse(
        "done",
        payload={
            "thread_id": thread_id,
            "message_id": mid,
            "mode": mode,
            "lane": g["lane"],
            "operator": final_operator,
            "confidence": g["confidence"],
            "grounded": out["grounded"],
            "ungrounded": out["ungrounded"],
            "trailing_question": out["trailing_question"],
            "graph": kg.get_graph(conn, thread_id),
            "trace_id": trace_id,
            "extraction": ext_summary,
            "clarify": clarify,
            "analogy_opt_in": analogy_opt_in,
        },
    )
