import functools
import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, TypedDict

import httpx
from langgraph.graph import END, StateGraph

from . import extractor, gate, kg, llm, retrieve, synth, trace
from .config import settings


@dataclass
class Deps:
    """Injected side-effects, so the graph runs fully offline in tests (stub retrieve + complete)."""

    retrieve: Callable[[str, int, Any], list[dict]]
    complete: Callable[..., str]
    extract: Callable[[str, Any, str], dict] | None = None  # (text, conn, user_id) -> extraction


def default_deps(provider: str, model: str) -> Deps:
    extract_complete = functools.partial(
        llm.complete, provider=settings.extract_provider,
        model=settings.extract_model, timeout=settings.extract_timeout,
    )
    return Deps(
        retrieve=retrieve.blend,
        complete=functools.partial(llm.complete, provider=provider, model=model),
        extract=lambda text, conn, user_id: extractor.extract(
            text, extract_complete, conn=conn, user_id=user_id),
    )


class TurnState(TypedDict, total=False):
    conn: Any
    deps: Deps
    query: str
    mode: str
    thread_id: str
    lane: str
    operator: str
    confidence: float
    candidates: list
    grounded: list
    ungrounded: list
    trailing_question: Any
    topic_id: str
    trace_id: str
    user_id: str
    extraction: Any
    query_id: str
    operator_override: Any
    goal_override: Any
    opt_in_analogy: bool


def _gate(s: TurnState) -> dict:
    with trace.span(s["conn"], s["trace_id"], "gate", user_id=s["user_id"], inp=s["query"]) as box:
        out = gate.classify(s["conn"], s["query"], s["deps"].complete, user_id=s["user_id"])
        box["output"] = out
    return out


def _extract(s: TurnState) -> dict:
    with trace.span(s["conn"], s["trace_id"], "extract", user_id=s["user_id"], inp=s["query"],
                    model=f"{settings.extract_provider}:{settings.extract_model}") as box:
        try:
            ext = s["deps"].extract(s["query"], s["conn"], s["user_id"]) if s["deps"].extract else None
        except (ValueError, httpx.HTTPError) as e:
            # log-and-surface: a failed extraction falls back to gate values, never kills the turn
            box["output"] = {"error": str(e)}
            return {"extraction": None}
        if ext is None:
            box["output"] = {"skipped": True}
            return {"extraction": None}
        box["output"] = {k: ext[k] for k in ("schema_tag", "skeleton", "operator", "goal", "confidence")}

    # Apply overrides: user's chip answer wins
    if s.get("goal_override"):
        ext = {**ext, "goal": s["goal_override"]}  # user's chip answer wins

    upd: dict = {"extraction": ext}
    if s.get("operator_override"):
        upd["operator"] = s["operator_override"]          # user said so — beats both, logs nothing
    elif ext["operator"] != s.get("operator"):
        conn = s["conn"]
        conn.execute(
            "INSERT INTO operator_disagreement_log(id,user_id,query_id,gate_op,extractor_op,ts) "
            "VALUES(?,?,?,?,?,?)",
            (str(uuid.uuid4()), s["user_id"], s.get("query_id"), s.get("operator"),
             ext["operator"], _now()),
        )
        conn.commit()
        upd["operator"] = ext["operator"]                 # spec B1: extractor wins + log
    return upd


def _retrieve(s: TurnState) -> dict:
    with trace.span(s["conn"], s["trace_id"], "retrieve", user_id=s["user_id"], inp=s["query"]) as box:
        cands = s["deps"].retrieve(s["query"], settings.retrieve_k, s["conn"])
        box["output"] = {"n_candidates": len(cands),
                         "work_ids": [c.get("work_id") for c in cands if c.get("work_id")]}
    return {"candidates": cands}


def _synthesize(s: TurnState) -> dict:
    with trace.span(s["conn"], s["trace_id"], "synthesize", user_id=s["user_id"],
                    inp={"query": s["query"], "mode": s["mode"]}) as box:
        # Lane A suppresses analogies unless user opted in
        allow_analogy = not (s.get("lane") == "A" and not s.get("opt_in_analogy"))
        out = synth.synthesize(s["query"], s["mode"], s["candidates"], s["deps"].complete,
                               allow_analogy=allow_analogy)
        box["output"] = {"n_grounded": len(out["grounded"]), "n_ungrounded": len(out["ungrounded"]),
                         "trailing_question": out["trailing_question"], "allow_analogy": allow_analogy}
    return out


def _kg_write(s: TurnState) -> dict:
    with trace.span(s["conn"], s["trace_id"], "kg_write", user_id=s["user_id"]) as box:
        topic_id = kg.write_turn(s["conn"], s["thread_id"], s["query"], s["grounded"], s["candidates"],
                                 user_id=s["user_id"], extraction=s.get("extraction"))
        box["output"] = {"topic_id": topic_id}
    return {"topic_id": topic_id}


def _build():
    g = StateGraph(TurnState)
    g.add_node("gate", _gate)
    g.add_node("extract", _extract)
    g.add_node("retrieve", _retrieve)
    g.add_node("synthesize", _synthesize)
    g.add_node("kg_write", _kg_write)
    g.set_entry_point("gate")
    g.add_edge("gate", "extract")
    g.add_edge("extract", "retrieve")
    g.add_edge("retrieve", "synthesize")
    g.add_edge("synthesize", "kg_write")
    g.add_edge("kg_write", END)
    return g.compile()


APP = _build()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def run_turn(
    conn,
    *,
    query: str,
    mode: str = "joe",
    provider: str = "ollama",
    model: str = "",
    thread_id: str | None = None,
    deps: Deps | None = None,
    user_id: str = "local",
    operator: str | None = None,
    goal: str | None = None,
    opt_in_analogy: bool = False,
) -> dict:
    deps = deps or default_deps(provider, model)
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

    out = APP.invoke({"conn": conn, "deps": deps, "query": query, "mode": mode, "thread_id": thread_id,
                      "trace_id": trace_id, "user_id": user_id,
                      "operator_override": operator, "goal_override": goal, "opt_in_analogy": opt_in_analogy})

    grounded = out.get("grounded", [])
    ungrounded = out.get("ungrounded", [])
    tq = out.get("trailing_question")
    lane, operator, conf = out.get("lane"), out.get("operator"), out.get("confidence")
    # analogy_opt_in is True when Lane A suppressed analogies (offers the opt-in affordance)
    analogy_opt_in = lane == "A" and not opt_in_analogy

    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,trace_id,provider,model,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None, json.dumps(grounded), json.dumps(ungrounded),
         tq, mode, lane, operator, conf, trace_id, provider, model, _now(), user_id),
    )
    conn.commit()

    ext = out.get("extraction")
    clarify = None
    ext_summary = None
    if ext:
        ext_summary = {"schema_tag": ext["schema_tag"], "operator": out.get("operator"),
                       "goal": ext["goal"]}
        cc = ext["confidence"]
        if (cc["operator"] < settings.clarify_conf_threshold
                or cc["goal"] < settings.clarify_conf_threshold):
            clarify = {"operator_options": list(extractor.OPERATORS),
                       "goal_options": list(extractor.GOALS)}

    return {
        "thread_id": thread_id,
        "message_id": mid,
        "mode": mode,
        "lane": lane,
        "operator": operator,
        "confidence": conf,
        "grounded": grounded,
        "ungrounded": ungrounded,
        "trailing_question": tq,
        "graph": kg.get_graph(conn, thread_id),
        "trace_id": trace_id,
        "extraction": ext_summary,
        "clarify": clarify,
        "analogy_opt_in": analogy_opt_in,
    }
