import json
import logging
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from . import db, feedback, kg, pipeline, stream, thread_synth, trace, turn
from .config import PROVIDERS, settings

app = FastAPI(title="RSB M0")


def _db():
    # Fresh connection per request: sync endpoints run in FastAPI's threadpool, and a single shared
    # sqlite connection is not safe across threads. Low-traffic demo → per-request connect is fine.
    return db.connect(settings.db_path)


@app.on_event("startup")
def _startup():
    c = _db()
    db.init_db(c)
    c.close()


class ChatIn(BaseModel):
    query: str
    mode: str = "joe"  # default Joe Sharp (companion-leaning) — brief §Frontend.2
    provider: str | None = None
    model: str | None = None
    thread_id: str | None = None
    user_id: str = "local"
    operator: str | None = None
    goal: str | None = None
    opt_in_analogy: bool = False
    focus_mode: str = "both"


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/providers")
def providers():
    return {
        "default": {"provider": settings.default_provider, "model": settings.default_model},
        "providers": [
            {
                "id": k,
                "name": k.capitalize(),
                "models": v["models"],
                "has_key": k == "ollama" or bool(v["key"]),
            }
            for k, v in PROVIDERS.items()
        ],
    }


@app.post("/chat")
def chat(inp: ChatIn):
    provider = inp.provider or settings.default_provider
    models = PROVIDERS.get(provider, {}).get("models") or [settings.default_model]
    model = inp.model or models[0]
    c = _db()
    try:
        return pipeline.run_turn(
            c, query=inp.query, mode=inp.mode, provider=provider, model=model,
            thread_id=inp.thread_id, user_id=inp.user_id,
            operator=inp.operator, goal=inp.goal, opt_in_analogy=inp.opt_in_analogy,
            focus_mode=inp.focus_mode,
        )
    except Exception as e:  # noqa: BLE001 — surface structured, log full traceback (zero-silent-failure)
        logging.getLogger("rsb.api").exception("chat turn failed")
        return JSONResponse(status_code=502, content={"error": str(e)})
    finally:
        c.close()


class RegenerateIn(BaseModel):
    message_id: str
    mode: str
    user_id: str = "local"


@app.post("/chat/regenerate")
def chat_regenerate(inp: RegenerateIn):
    """Task 7: re-render an existing assistant turn in the other mode from cached trace state.

    Synthesis-only (grounded pass + bridge pass) — no new retrieval, no new extraction. 404s when
    the message/trace/cached stages required to rebuild the turn aren't there.
    """
    c = _db()
    try:
        return turn.regenerate(c, message_id=inp.message_id, mode=inp.mode, user_id=inp.user_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except Exception as e:  # noqa: BLE001 — surface structured, log full traceback (zero-silent-failure)
        logging.getLogger("rsb.api").exception("chat regenerate failed")
        return JSONResponse(status_code=502, content={"error": str(e)})
    finally:
        c.close()


@app.post("/chat/stream")
def chat_stream(inp: ChatIn):
    provider = inp.provider or settings.default_provider
    models = PROVIDERS.get(provider, {}).get("models") or [settings.default_model]
    model = inp.model or models[0]

    def gen():
        c = _db()
        try:
            yield from stream.stream_turn(
                c, query=inp.query, mode=inp.mode, provider=provider, model=model,
                thread_id=inp.thread_id, user_id=inp.user_id,
                operator=inp.operator, goal=inp.goal, opt_in_analogy=inp.opt_in_analogy,
                focus_mode=inp.focus_mode,
            )
        except Exception as e:  # noqa: BLE001 — surface as an SSE error event, don't drop the stream
            yield f"data: {json.dumps({'event': 'error', 'message': str(e)})}\n\n"
        finally:
            c.close()

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/graph")
def graph(thread_id: str | None = None):
    c = _db()
    try:
        return kg.get_graph(c, thread_id)
    finally:
        c.close()


@app.get("/threads")
def threads():
    c = _db()
    try:
        rows = c.execute(
            "SELECT id,title,mode,provider,model,created_at FROM thread ORDER BY created_at DESC"
        ).fetchall()
        return {"threads": [dict(r) for r in rows]}
    finally:
        c.close()


@app.get("/threads/{tid}")
def thread(tid: str):
    c = _db()
    try:
        rows = c.execute(
            "SELECT id,trace_id,role,content,grounded_json,ungrounded_json,bridge_json,followups_json,"
            "bridge_note,trailing_question,mode,lane,operator,created_at FROM message "
            "WHERE thread_id=? ORDER BY created_at",
            (tid,),
        ).fetchall()
        return {"thread_id": tid, "messages": [dict(r) for r in rows]}
    finally:
        c.close()


class SynthesizeIn(BaseModel):
    provider: str | None = None
    model: str | None = None
    mode: str = "joe"
    user_id: str = "local"


@app.post("/threads/{tid}/synthesize")
def synthesize_thread_endpoint(tid: str, inp: SynthesizeIn):
    c = _db()
    try:
        row = c.execute("SELECT provider, model FROM thread WHERE id=?", (tid,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail=f"thread not found: {tid}")
        provider = inp.provider or row["provider"] or settings.default_provider
        models = PROVIDERS.get(provider, {}).get("models") or [settings.default_model]
        model = inp.model or row["model"] or models[0]
        deps = pipeline.default_deps(provider, model)
        return thread_synth.synthesize_thread(c, tid, deps.complete,
                                              mode=inp.mode, user_id=inp.user_id)
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001 — surface structured, log full traceback
        logging.getLogger("rsb.api").exception("thread synthesize failed")
        return JSONResponse(status_code=502, content={"error": str(e)})
    finally:
        c.close()


@app.get("/trace/{trace_id}")
def get_trace(trace_id: str):
    c = _db()
    try:
        return {"trace_id": trace_id, "stages": trace.get_trace(c, trace_id)}
    finally:
        c.close()


@app.get("/admin/latency")
def admin_latency():
    c = _db()
    try:
        return trace.stage_latencies(c)
    finally:
        c.close()


class FeedbackIn(BaseModel):
    pair_hash: str
    surfaced_in: Literal["laneC", "laneB", "laneA_optin", "push"]
    mode: str | None = None
    surprising: bool | None = None
    useful: bool | None = None
    dismissed: bool = False
    note: str | None = None
    user_id: str = "local"


@app.post("/feedback")
def post_feedback(inp: FeedbackIn):
    c = _db()
    try:
        return {"id": feedback.add(c, **inp.model_dump())}
    finally:
        c.close()


@app.get("/feedback/rates")
def feedback_rates(group_by: str = "surfaced_in,mode"):
    c = _db()
    try:
        return {"rates": feedback.rates(c, tuple(p.strip() for p in group_by.split(",")))}
    finally:
        c.close()
