import functools
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from . import db, extractor, llm, retrieve, turn
from .config import settings

# Thin façade: the LangGraph pipeline is GONE (Task 6). `turn.run` is the single orchestration engine
# for both /chat and /chat/stream; this module just holds the dependency-injection struct + the
# `run_turn` delegation the existing offline tests import. Everything runs fully offline in tests by
# stubbing `retrieve` + `complete` (and `extract`/`thread_conn` when the extractor is in the loop).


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


def default_deps(provider: str, model: str) -> Deps:
    extract_complete = functools.partial(
        llm.complete, provider=settings.extract_provider,
        model=settings.extract_model, timeout=settings.extract_timeout,
    )
    # stream_chat is ollama-native only this phase; wire it for ollama, else non-stream (None).
    stream = (functools.partial(llm.stream_chat, provider=provider, model=model)
              if provider == "ollama" else None)
    return Deps(
        retrieve=retrieve.blend,
        complete=functools.partial(llm.complete, provider=provider, model=model),
        extract=lambda text, conn, user_id: extractor.extract(
            text, extract_complete, conn=conn, user_id=user_id),
        stream=stream,
        thread_conn=lambda: db.connect(settings.db_path),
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
) -> dict:
    """Non-streaming entrypoint: delegate to the single engine with no emit callback."""
    return turn.run(
        conn, query=query, mode=mode, provider=provider, model=model, thread_id=thread_id,
        deps=deps, user_id=user_id, operator=operator, goal=goal, opt_in_analogy=opt_in_analogy,
        focus_mode=focus_mode,
    )
