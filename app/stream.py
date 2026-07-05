import json
import queue
import threading

from . import deep, turn
from .pipeline import default_deps

# SSE adapter over the single engine (Task 6). `turn.run` is synchronous and pushes events through an
# `emit` callback; a generator can't yield from inside a callback, so we run turn.run on a worker
# thread and drain a queue.Queue on this thread until the sentinel. Every event turn.run emits (the
# preserved stage labels gate/gated/retrieve/retrieved/synthesize/extract/extracted PLUS the §5
# content events sources/token/grounded/bridge|bridge_note/termination/followups/done) is serialized
# verbatim as one SSE line. A crash inside turn.run surfaces as the existing SSE `error` event.


def _sse(event: dict) -> str:
    return f"data: {json.dumps(event)}\n\n"


def stream_turn(conn, *, query, mode, provider, model, thread_id=None, deps=None, user_id="local",
                operator=None, goal=None, opt_in_analogy=False, focus_mode="both"):
    deps = deps or default_deps(provider, model)
    q: queue.Queue = queue.Queue()

    def _worker():
        try:
            turn.run(conn, query=query, mode=mode, provider=provider, model=model,
                     thread_id=thread_id, deps=deps, user_id=user_id, operator=operator,
                     goal=goal, opt_in_analogy=opt_in_analogy, focus_mode=focus_mode, emit=q.put)
        except Exception as e:  # noqa: BLE001 — surface as an SSE error event, never drop the stream
            q.put({"event": "error", "message": str(e)})
        finally:
            q.put(None)  # sentinel: worker is done, all DB work committed on the main conn

    t = threading.Thread(target=_worker)
    t.start()
    try:
        while True:
            ev = q.get()
            if ev is None:
                break
            yield _sse(ev)
    finally:
        # ALWAYS join — a mid-stream client disconnect raises GeneratorExit at the yield above, and
        # without this the caller's `finally: conn.close()` could close the request conn while the
        # worker is still mid-turn on it. The worker runs to completion (its writes land; the
        # remaining queue items just go unread), then we return and the conn is safe to close.
        t.join()


def stream_research(conn, args: dict):
    """SSE adapter for deep.research — same queue-worker pattern as stream_turn."""
    q: queue.Queue = queue.Queue()

    def _worker():
        try:
            result = deep.research(conn, deps=default_deps(args["provider"], args["model"]),
                                   emit=q.put, **args)
            q.put({"event": "deep_result", "payload": result})
        except Exception as e:  # noqa: BLE001 — surface as SSE error, never drop the stream
            q.put({"event": "error", "message": str(e)})
        finally:
            q.put(None)

    t = threading.Thread(target=_worker)
    t.start()
    try:
        while True:
            ev = q.get()
            if ev is None:
                break
            yield _sse(ev)
    finally:
        t.join()  # same conn-safety join as stream_turn
