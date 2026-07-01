import functools
import json
import uuid
from datetime import datetime, timezone

from . import gate, kg, llm, retrieve, synth
from .config import settings

# SSE streaming of a turn. The answer is a structured card (grounded/ungrounded/question), so we don't
# stream half-parsed JSON — we stream the PIPELINE as it runs (classify → search → synthesize) then
# deliver the finished card in a `done` event. That kills the "is it frozen?" wait without showing the
# user raw JSON tokens. ponytail: reuses the same node fns as pipeline.run_turn; only orchestration differs.


def _sse(event: str, **data) -> str:
    return f"data: {json.dumps({'event': event, **data})}\n\n"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def stream_turn(conn, *, query, mode, provider, model, thread_id=None):
    complete = functools.partial(llm.complete, provider=provider, model=model)
    now = _now()
    if not thread_id:
        thread_id = str(uuid.uuid4())
        conn.execute(
            "INSERT INTO thread(id,title,mode,provider,model,created_at) VALUES(?,?,?,?,?,?)",
            (thread_id, query[:60], mode, provider, model, now),
        )
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,created_at) VALUES(?,?,?,?,?)",
        (str(uuid.uuid4()), thread_id, "user", query, now),
    )
    conn.commit()

    yield _sse("stage", stage="gate", label="Classifying the question")
    g = gate.classify(conn, query, complete)
    yield _sse("stage", stage="gated", label=f"Lane {g['lane']} · {g['operator']}",
               lane=g["lane"], operator=g["operator"])

    yield _sse("stage", stage="retrieve", label="Searching OpenAlex + web")
    cands = retrieve.blend(query, settings.retrieve_k, conn)
    ng = sum(1 for c in cands if c.get("work_id"))
    yield _sse("stage", stage="retrieved", label=f"{len(cands)} sources · {ng} grounded", n=len(cands))

    who = "Joe Sharp" if mode == "joe" else "John Stonk"
    yield _sse("stage", stage="synthesize", label=f"{who} is synthesizing")
    out = synth.synthesize(query, mode, cands, complete)
    kg.write_turn(conn, thread_id, query, out["grounded"], cands)

    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,provider,model,created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None, json.dumps(out["grounded"]), json.dumps(out["ungrounded"]),
         out["trailing_question"], mode, g["lane"], g["operator"], g["confidence"], provider, model, _now()),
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
        },
    )
