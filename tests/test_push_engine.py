import json

from app import db, graduation, push
from app.config import settings


def _node(c, nid, domain, tag, skel):
    # kind="topic" matches push.candidates()'s query (see test_push_candidates.py's fixture) —
    # only topic nodes carry the schema_tag used for cross-domain matching.
    c.execute("INSERT INTO kg_node(id,user_id,label,kind,domain,schema_tag,skeleton_json,"
              "created_at) VALUES(?,?,?,?,?,?,?,?)",
              (nid, "local", nid, "topic", domain, tag, json.dumps(skel), "t"))
    c.commit()


_SKEL = [{"relation": "TRIGGERS", "args": ["a", "b"]},
         {"relation": "AMPLIFIES", "args": ["b", "c"]}]
_NEW = {"id": "WNEW", "schema_tag": "cascade", "skeleton": _SKEL, "domain": "finance"}


def _grad(monkeypatch, value):
    monkeypatch.setattr(graduation, "graduated", lambda *a, **k: {"graduated": value})


def test_gated_when_not_graduated(monkeypatch):
    _grad(monkeypatch, False)
    c = db.connect(":memory:")
    db.init_db(c)
    _node(c, "WFar", "ecology", "cascade", _SKEL)
    out = push.push_on_insertion(c, _NEW, "local")
    c.close()
    assert out["surfaced"] is None and out["gated"] == "not_graduated"


def test_surfaces_one_queues_rest(monkeypatch):
    _grad(monkeypatch, True)
    c = db.connect(":memory:")
    db.init_db(c)
    _node(c, "WFar1", "ecology", "cascade", _SKEL)
    _node(c, "WFar2", "biology", "cascade", _SKEL)
    out = push.push_on_insertion(c, _NEW, "local")
    # one surfaced, the other queued; a bridge_surfaced row was written for the surfaced pair
    n_rows = c.execute("SELECT COUNT(*) AS n FROM bridge_surfaced").fetchone()["n"]
    c.close()
    assert out["surfaced"] is not None
    assert len(out["queued"]) == 1
    assert n_rows == 1


def test_session_cap_blocks(monkeypatch):
    _grad(monkeypatch, True)
    c = db.connect(":memory:")
    db.init_db(c)
    _node(c, "WFar", "ecology", "cascade", _SKEL)
    out = push.push_on_insertion(c, _NEW, "local", session_pushed=settings.push_session_cap)
    c.close()
    assert out["surfaced"] is None and out["gated"] == "session_cap"
