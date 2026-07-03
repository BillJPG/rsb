"""Spec §3: every table carries user_id — verify one turn stamps it end-to-end."""
from app import db
from app.pipeline import Deps, run_turn

_CANDS = [
    {"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
     "url": "u", "domain": "finance", "year": 2000, "authors": []},
]


def _stub_complete(messages, **kw):
    p = messages[-1]["content"]
    if '"lane"' in p:
        return '{"lane":"B","operator":"compare","confidence":0.8}'
    if '"off_intent"' in p:              # Fix-B (lane B) — keep everything
        return '{"off_intent":[]}'
    # grounded pass (Task 6): prose citing [1] → W1 becomes a grounded work node + query_work edge,
    # so kg_edge gets a row to stamp user_id on.
    return "compare a and b [1]"


def test_one_turn_stamps_user_id_on_every_row():
    c = db.connect(":memory:")
    db.init_db(c)
    run_turn(c, query="compare a and b", mode="joe", user_id="u42",
             deps=Deps(retrieve=lambda q, k, cn: _CANDS, complete=_stub_complete))
    for table in ("thread", "message", "query_log", "kg_node", "kg_edge", "trace"):
        vals = {r["user_id"] for r in c.execute(f"SELECT user_id FROM {table}")}
        assert vals == {"u42"}, f"{table}: {vals}"
