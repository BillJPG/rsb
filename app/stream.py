import json
import uuid
from datetime import datetime, timezone

from . import gate, kg, llm, retrieve, synth, trace
from .config import settings
from .pipeline import Deps, default_deps

# SSE streaming of a turn. The answer is a structured card (grounded/ungrounded/question), so we don't
# stream half-parsed JSON — we stream the PIPELINE as it runs (classify → search → synthesize) then
# deliver the finished card in a `done` event. That kills the "is it frozen?" wait without showing the
# user raw JSON tokens. ponytail: reuses the same node fns as pipeline.run_turn; only orchestration differs.


def _sse(event: str, **data) -> str:
    return f"data: {json.dumps({'event': event, **data})}\n\n"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def stream_turn(conn, *, query, mode, provider, model, thread_id=None, deps=None, user_id="local"):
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
        out = synth.synthesize(query, mode, cands, complete)
        box["output"] = {"n_grounded": len(out["grounded"]), "n_ungrounded": len(out["ungrounded"]),
                         "trailing_question": out["trailing_question"]}

    with trace.span(conn, trace_id, "kg_write", user_id=user_id) as box:
        topic_id = kg.write_turn(conn, thread_id, query, out["grounded"], cands, user_id=user_id)
        box["output"] = {"topic_id": topic_id}

    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,trace_id,provider,model,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None, json.dumps(out["grounded"]), json.dumps(out["ungrounded"]),
         out["trailing_question"], mode, g["lane"], g["operator"], g["confidence"], trace_id, provider, model,
         _now(), user_id),
    )
    conn.commit()

    yield _sse(
        "done",
        payload={
            "thread_id": thread_id,
            "message_id": mid,
            "mode": mode,
            "lane": g["lane"],
            "operator": g["operator"],
            "confidence": g["confidence"],
            "grounded": out["grounded"],
            "ungrounded": out["ungrounded"],
            "trailing_question": out["trailing_question"],
            "graph": kg.get_graph(conn, thread_id),
            "trace_id": trace_id,
        },
    )
