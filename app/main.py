import json
import logging
import time
import uuid
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from . import (db, deep, feedback, graduation, kg, pipeline, route_model, stream, thread_synth,
               trace, turn)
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


class OAChatIn(BaseModel):
    messages: list[dict]
    mode: str = "john"        # OpenAI callers want the answer, not the Socratic follow-up → Oracle
    provider: str | None = None
    model: str | None = None
    focus_mode: str = "web"   # API callers default to Perplexity-like web citations
    user_id: str = "local"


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
    model = route_model.pick_model(inp.query, provider, inp.model) or models[0]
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
    model = route_model.pick_model(inp.query, provider, inp.model) or models[0]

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


class ResearchIn(BaseModel):
    query: str
    provider: str | None = None
    model: str | None = None
    thread_id: str | None = None
    user_id: str = "local"


def _research_args(inp: ResearchIn) -> dict:
    provider = inp.provider or settings.default_provider
    models = PROVIDERS.get(provider, {}).get("models") or [settings.default_model]
    return {"query": inp.query, "provider": provider, "model": inp.model or models[0],
            "thread_id": inp.thread_id, "user_id": inp.user_id}


@app.post("/research")
def research_endpoint(inp: ResearchIn):
    """Deep-research mode: bounded multi-round search/read/reflect loop -> one cited report."""
    args = _research_args(inp)
    c = _db()
    try:
        return deep.research(c, deps=pipeline.default_deps(args["provider"], args["model"]),
                             **args)
    except Exception as e:  # noqa: BLE001 — zero-silent-failure: structured 502 + full traceback
        logging.getLogger("rsb.api").exception("research failed")
        return JSONResponse(status_code=502, content={"error": str(e)})
    finally:
        c.close()


@app.post("/research/stream")
def research_stream(inp: ResearchIn):
    args = _research_args(inp)

    def gen():
        c = _db()
        try:
            yield from stream.stream_research(c, args)
        except Exception as e:  # noqa: BLE001
            yield f"data: {json.dumps({'event': 'error', 'message': str(e)})}\n\n"
        finally:
            c.close()

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/v1/chat/completions")
def openai_chat_completions(inp: OAChatIn):
    """Minimal OpenAI-compatible shim → RSB engine.

    Plus Perplexity-style citations and search_results.

    Single-shot: uses only the last user message; each call is a fresh thread with no
    conversation history.
    """
    user_msgs = [m for m in inp.messages if m.get("role") == "user"]
    if not user_msgs:
        raise HTTPException(status_code=400, detail="no user message")
    query = user_msgs[-1].get("content") or ""
    provider = inp.provider or settings.default_provider
    models = PROVIDERS.get(provider, {}).get("models") or [settings.default_model]
    model = inp.model or models[0]
    c = _db()
    try:
        r = pipeline.run_turn(c, query=query, mode=inp.mode, provider=provider, model=model,
                              user_id=inp.user_id, focus_mode=inp.focus_mode)
    except Exception as e:  # noqa: BLE001 — surface structured (zero-silent-failure)
        logging.getLogger("rsb.api").exception("openai shim turn failed")
        return JSONResponse(status_code=502, content={"error": str(e)})
    finally:
        c.close()
    content = "\n\n".join(seg["text"] for seg in r.get("grounded", []))
    cites = r.get("citations", [])
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:24]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": f"{provider}:{model}",
        "choices": [{"index": 0, "finish_reason": "stop",
                     "message": {"role": "assistant", "content": content}}],
        "usage": {},
        "citations": [ct.get("url") for ct in cites if ct.get("url")],
        "search_results": [{"title": ct.get("title"), "url": ct.get("url"),
                            "snippet": ct.get("title"), "date": None} for ct in cites],
        "trace_id": r.get("trace_id"),
    }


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


@app.get("/admin/graduation")
def admin_graduation(user_id: str = "local"):
    c = _db()
    try:
        return graduation.graduated(c, user_id)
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
