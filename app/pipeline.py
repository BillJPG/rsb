import functools
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from . import db, extractor, fetch, llm, retrieve, turn
from . import decompose as decompose_mod
from . import rerank as _rerank_mod
from .config import settings

log = logging.getLogger("rsb.pipeline")

# Thin façade: the LangGraph pipeline is GONE (Task 6). `turn.run` is the single orchestration engine
# for both /chat and /chat/stream; this module just holds the dependency-injection struct + the
# `run_turn` delegation the existing offline tests import. Everything runs fully offline in tests by
# stubbing `retrieve` + `complete` (and `extract`/`thread_conn` when the extractor is in the loop).

# Optional cross-encoder: build ONCE per process (model load is expensive) — never per turn.
try:
    _CROSS = _rerank_mod.make_cross() if settings.rerank_enabled else None
except Exception as e:  # noqa: BLE001 — a broken optional dep disables the cross-encoder, never breaks deps
    logging.getLogger("rsb.pipeline").warning("make_cross failed, disabling cross-encoder: %s", e)
    _CROSS = None


def _default_thread_conn():
    # The extract worker runs on its OWN connection (never the main conn). Tests pass `lambda: None`.
    return db.connect(settings.db_path)


@dataclass
class Deps:
    retrieve: Callable[[str, int, Any], list[dict]]
    complete: Callable[..., str]
    extract: Callable[[str, Any, str], dict] | None = None  # (text, conn, user_id) -> extraction
    stream: Callable | None = None                          # ollama-only token stream for Phase A
    thread_conn: Callable[[], Any] = _default_thread_conn   # fresh conn for the off-thread extractor
    # Task 6: the rerank middle. (query, candidates, conn) -> reranked candidates. None disables it
    # (existing offline tests build Deps without this kwarg and must keep skipping the stage).
    rerank: Callable[[str, list[dict], Any], list[dict]] | None = None
    # Phase 2 Task 5: content-fetch enrich. (query, candidates, conn) -> enriched candidates.
    # None disables it (existing offline tests build Deps without this kwarg and must keep
    # skipping the stage).
    enrich: Callable[[str, list[dict], Any], list[dict]] | None = None
    # Phase 3 Task 3: decompose the query into sub-queries for retrieval fan-out.
    # (query) -> sub_queries. None disables it (existing offline tests build Deps without this
    # kwarg and must keep skipping the stage — single-query retrieval only).
    decompose: Callable[[str], list[str]] | None = None


def default_deps(provider: str, model: str) -> Deps:
    extract_complete = functools.partial(
        llm.complete, provider=settings.extract_provider,
        model=settings.extract_model, timeout=settings.extract_timeout,
    )
    # stream_chat is ollama-native only this phase; wire it for ollama, else non-stream (None).
    stream = (functools.partial(llm.stream_chat, provider=provider, model=model)
              if provider == "ollama" else None)

    def _do_rerank(q, cands, conn):
        return _rerank_mod.rerank(q, cands, embed=llm.embed, cross=_CROSS, conn=conn)

    return Deps(
        retrieve=retrieve.blend,
        complete=functools.partial(llm.complete, provider=provider, model=model),
        extract=lambda text, conn, user_id: extractor.extract(
            text, extract_complete, conn=conn, user_id=user_id),
        stream=stream,
        thread_conn=lambda: db.connect(settings.db_path),
        rerank=_do_rerank if settings.rerank_enabled else None,
        enrich=(lambda q, cands, conn: fetch.enrich(q, cands, embed=llm.embed, conn=conn))
        if settings.fetch_enabled else None,
        decompose=(lambda q: decompose_mod.decompose(
            q, functools.partial(llm.complete, provider=provider, model=model)))
        if settings.decompose_enabled else None,
    )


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
    focus_mode: str = "both",
    emit=None,
) -> dict:
    """Delegate to the single engine. `emit` is optional (offline tests inspect the event stream
    without going through the SSE adapter); omitted, it's the same no-emit-callback entrypoint."""
    return turn.run(
        conn, query=query, mode=mode, provider=provider, model=model, thread_id=thread_id,
        deps=deps, user_id=user_id, operator=operator, goal=goal, opt_in_analogy=opt_in_analogy,
        focus_mode=focus_mode, emit=emit,
    )
