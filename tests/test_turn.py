"""Two-phase turn: grounded never waits on extract/bridge; honest bridge_note; §5 event order."""
import json
import threading
import time
import uuid

from fastapi.testclient import TestClient

from app import db, main
from app.config import settings
from app.pipeline import Deps
from app import turn

_BASE = [{"source": "openalex", "work_id": "W1", "title": "t", "snippet": "s", "url": "u",
          "domain": "finance", "year": 2000, "authors": [], "conditioning": "base"}]
_EXT = {"schema_tag": "tipping-point",
        "skeleton": [{"relation": "AMPLIFIES", "args": ["a", "b"]},
                     {"relation": "THRESHOLD_TRIGGERS", "args": ["b", "c"]}],
        "role_bindings": {}, "operator": "mechanism", "goal": "explain",
        "confidence": {k: 0.9 for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
        "schema_lib_version": "1"}


def _complete(messages, **kw):
    p = messages[-1]["content"]
    if '"lane"' in p:
        return '{"lane":"C","operator":"mechanism","confidence":0.9}'
    if '"near"' in p:
        return '{"near":["economics"],"far":["ecology"]}'
    if '"query"' in p and "NATIVE" in p:
        return '{"query":"why do reefs collapse abruptly?"}'
    if '"bridge_claim"' in p or "HYPOTHESIS" in p:
        return json.dumps({"bridge_claim": "communities are reefs", "ungrounded": [],
                           "trailing_question": "where is your reef?", "related_followups": ["a", "b", "c"]})
    return "Grounded prose about collapse [1]."


def _deps(extract=None, slow_extract_s=0.0):
    def ext(text, conn, user_id):
        time.sleep(slow_extract_s)
        return dict(_EXT) if extract is None else extract(text, conn, user_id)
    return Deps(retrieve=lambda q, k, c: list(_BASE), complete=_complete,
                extract=ext, thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_grounded_does_not_wait_for_slow_extract():
    events = []
    out = turn.run(_fresh(), query="why collapse", deps=_deps(slow_extract_s=1.5),
                   emit=events.append)
    names = [e["event"] for e in events]
    grounded_i = names.index("grounded")
    ts = {e["event"]: i for i, e in enumerate(events)}
    assert "bridge" in names or "bridge_note" in names
    assert grounded_i < names.index("bridge" if "bridge" in names else "bridge_note")
    assert out["grounded"] and out["citations"][0]["n"] == 1


def test_event_order_contract():
    events = []
    turn.run(_fresh(), query="why collapse", deps=_deps(), emit=events.append)
    names = [e["event"] for e in events]
    core = [n for n in names if n in ("sources", "grounded", "termination", "followups", "done")]
    assert core == ["sources", "grounded", "termination", "followups", "done"]


def test_sources_event_carries_year_and_conditioning():
    """F2 sources-row AC (title, first author + year) + the `far` chip both need real fields on the
    wire — the sources event previously omitted `year`/`conditioning` even though every candidate
    already carries them (openalex.py sets `year`; retrieve.blend/frame_candidates set
    `conditioning`)."""
    events = []
    turn.run(_fresh(), query="why collapse", deps=_deps(), emit=events.append)
    sources_ev = next(e for e in events if e["event"] == "sources")
    assert sources_ev["sources"], "expected at least one source card"
    card = sources_ev["sources"][0]
    assert card["year"] == 2000
    assert card["conditioning"] == "base"


def test_bridge_failure_yields_honest_note_and_grounded_survives():
    def complete(messages, **kw):
        p = messages[-1]["content"]
        if '"lane"' in p:
            return '{"lane":"C","operator":"mechanism","confidence":0.9}'
        if '"near"' in p:
            raise RuntimeError("router down")
        return "Grounded prose [1]."

    deps = Deps(retrieve=lambda q, k, c: list(_BASE), complete=complete,
                extract=lambda t, c, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(_fresh(), query="why", deps=deps)
    assert out["grounded"]                                          # phase A undamaged
    assert out["bridge"] is None and "didn't complete" in out["bridge_note"]


def test_lane_a_default_has_no_bridge_stage():
    def complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        return "Plain answer [1]."

    c = _fresh()
    deps = Deps(retrieve=lambda q, k, cn: list(_BASE), complete=complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(c, query="what is X", deps=deps)
    assert out["bridge"] is None and out["analogy_opt_in"] is True
    from app import trace as trace_mod
    stages = [s["stage"] for s in trace_mod.get_trace(c, out["trace_id"])]
    assert "bridge" not in stages


def test_extract_worker_failure_contained():
    def boom(t, c, u):
        raise ValueError("garbage")

    out = turn.run(_fresh(), query="why", deps=_deps(extract=boom))
    assert out["extraction"] is None and out["grounded"]            # turn survives, surfaced in trace


def test_lane_c_bridge_round_trips_on_message_row_incl_pair_hash():
    conn = _fresh()
    out = turn.run(conn, query="why do reefs collapse", deps=_deps())
    assert out["bridge"] is not None and "pair_hash" in out["bridge"]

    row = conn.execute(
        "SELECT bridge_json, followups_json, bridge_note FROM message "
        "WHERE id=?", (out["message_id"],),
    ).fetchone()
    assert json.loads(row["bridge_json"]) == out["bridge"]
    assert "pair_hash" in json.loads(row["bridge_json"])
    assert json.loads(row["followups_json"]) == out["related_followups"]
    assert row["bridge_note"] == out["bridge_note"]


def test_lane_a_default_stores_null_bridge_and_non_null_followups():
    def complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        return "Plain answer [1]."

    conn = _fresh()
    deps = Deps(retrieve=lambda q, k, cn: list(_BASE), complete=complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)
    out = turn.run(conn, query="what is X", deps=deps)
    assert out["bridge"] is None

    row = conn.execute(
        "SELECT bridge_json, followups_json, bridge_note FROM message "
        "WHERE id=?", (out["message_id"],),
    ).fetchone()
    assert row["bridge_json"] is None                    # NULL, never the string "null"
    assert row["bridge_note"] is None
    assert row["followups_json"] is not None
    assert json.loads(row["followups_json"]) == out["related_followups"]


def test_threads_endpoint_passes_through_bridge_followups_bridge_note(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "db_path", str(tmp_path / "test_threads.db"))

    c = db.connect(settings.db_path)
    db.init_db(c)  # don't rely on the app's startup lifespan firing under TestClient
    tid = str(uuid.uuid4())
    mid = str(uuid.uuid4())
    trace_id = str(uuid.uuid4())
    now = "2026-01-01T00:00:00+00:00"
    c.execute(
        "INSERT INTO thread(id,title,mode,provider,model,created_at) VALUES(?,?,?,?,?,?)",
        (tid, "t", "joe", "ollama", "m", now),
    )
    bridge = {"claim": "x", "kind": "analogy", "far_domain": "ecology", "systematicity": 0.5,
              "pair_hash": "abc123"}
    c.execute(
        "INSERT INTO message(id,thread_id,role,content,bridge_json,followups_json,bridge_note,"
        "trace_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        (mid, tid, "assistant", None, json.dumps(bridge),
         json.dumps(["a", "b"]), None, trace_id, now),
    )
    c.commit()
    c.close()

    client = TestClient(main.app)
    resp = client.get(f"/threads/{tid}")
    assert resp.status_code == 200
    msg = resp.json()["messages"][0]
    # Phase 4 Task 6: /threads/{tid} also passes through `id`/`trace_id` so the frontend can wire
    # the regenerate button (api.regenerate needs message_id) on a RELOADED card, not just a live one.
    assert msg["id"] == mid
    assert msg["trace_id"] == trace_id
    assert json.loads(msg["bridge_json"]) == bridge
    assert json.loads(msg["followups_json"]) == ["a", "b"]
    assert msg["bridge_note"] is None


def test_followup_is_condensed_before_pipeline():
    """A second turn in a thread rewrites the contextual follow-up and runs the WHOLE pipeline on
    the standalone query — retrieve and kg both see the condensed text, not the raw chip."""
    seen = {}

    def complete(messages, **kw):
        p = messages[-1]["content"]
        if "Rewrite the LAST question" in p:
            return "why do coral reefs collapse abruptly?"
        if '"lane"' in p:
            return '{"lane":"A","operator":"lookup","confidence":0.95}'
        return "Grounded prose [1]."

    def retrieve(q, k, c):
        seen["retrieve_q"] = q
        return list(_BASE)

    c = _fresh()
    deps = Deps(retrieve=retrieve, complete=complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)
    # turn 1 seeds history
    first = turn.run(c, query="what is coral bleaching?", deps=deps)
    tid = first["thread_id"]
    # turn 2: a contextual follow-up in the SAME thread
    turn.run(c, query="Where else might this same structure show up?", thread_id=tid, deps=deps)
    assert seen["retrieve_q"] == "why do coral reefs collapse abruptly?"


def test_condense_span_recorded():
    c = _fresh()
    deps = _deps()
    first = turn.run(c, query="what is coral bleaching?", deps=deps)
    out = turn.run(c, query="what causes collapse?", thread_id=first["thread_id"], deps=deps)
    from app import trace as trace_mod
    stages = [s["stage"] for s in trace_mod.get_trace(c, out["trace_id"])]
    assert "condense" in stages
