import functools
import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, TypedDict

from langgraph.graph import END, StateGraph

from . import gate, kg, llm, retrieve, synth
from .config import settings


@dataclass
class Deps:
    """Injected side-effects, so the graph runs fully offline in tests (stub retrieve + complete)."""

    retrieve: Callable[[str, int, Any], list[dict]]
    complete: Callable[..., str]


def default_deps(provider: str, model: str) -> Deps:
    return Deps(
        retrieve=retrieve.blend,
        complete=functools.partial(llm.complete, provider=provider, model=model),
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


def _gate(s: TurnState) -> dict:
    return gate.classify(s["conn"], s["query"], s["deps"].complete)


def _retrieve(s: TurnState) -> dict:
    return {"candidates": s["deps"].retrieve(s["query"], settings.retrieve_k, s["conn"])}


def _synthesize(s: TurnState) -> dict:
    return synth.synthesize(s["query"], s["mode"], s["candidates"], s["deps"].complete)


def _kg_write(s: TurnState) -> dict:
    return {"topic_id": kg.write_turn(s["conn"], s["thread_id"], s["query"], s["grounded"], s["candidates"])}


def _build():
    g = StateGraph(TurnState)
    g.add_node("gate", _gate)
    g.add_node("retrieve", _retrieve)
    g.add_node("synthesize", _synthesize)
    g.add_node("kg_write", _kg_write)
    g.set_entry_point("gate")
    g.add_edge("gate", "retrieve")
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
) -> dict:
    deps = deps or default_deps(provider, model)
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

    out = APP.invoke({"conn": conn, "deps": deps, "query": query, "mode": mode, "thread_id": thread_id})

    grounded = out.get("grounded", [])
    ungrounded = out.get("ungrounded", [])
    tq = out.get("trailing_question")
    lane, operator, conf = out.get("lane"), out.get("operator"), out.get("confidence")

    mid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,ungrounded_json,"
        "trailing_question,mode,lane,operator,confidence,provider,model,created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (mid, thread_id, "assistant", None, json.dumps(grounded), json.dumps(ungrounded),
         tq, mode, lane, operator, conf, provider, model, _now()),
    )
    conn.commit()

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
    }
