import json
from datetime import datetime, timedelta, timezone

from app import db, feedback, push


def _node(c, nid, domain, tag, skel):
    c.execute("INSERT INTO kg_node(id,user_id,label,kind,domain,schema_tag,skeleton_json,"
              "created_at) VALUES(?,?,?,?,?,?,?,?)",
              (nid, "local", nid, "topic", domain, tag, json.dumps(skel), "t"))
    c.commit()


_SKEL = [{"relation": "TRIGGERS", "args": ["a", "b"]},
         {"relation": "AMPLIFIES", "args": ["b", "c"]}]
_NEW = {"id": "WNEW", "schema_tag": "cascade", "skeleton": _SKEL, "domain": "finance"}


def test_candidates_match_far_domain_same_tag():
    c = db.connect(":memory:")
    db.init_db(c)
    _node(c, "WFar", "ecology", "cascade", _SKEL)       # same tag, far domain, same skel -> match
    _node(c, "WNear", "finance", "cascade", _SKEL)      # SAME domain -> not far, excluded
    _node(c, "WOther", "ecology", "tipping", _SKEL)     # different tag -> excluded
    out = push.candidates(c, _NEW, "local", threshold=0.4)
    c.close()
    assert [x["target_id"] for x in out] == ["WFar"]
    assert out[0]["systematicity"] >= 0.4


def test_dedup_drops_cooldown_and_dismissed():
    c = db.connect(":memory:")
    db.init_db(c)
    ph_recent = feedback.pair_hash("WNEW", "WA")
    ph_dismissed = feedback.pair_hash("WNEW", "WB")
    now = datetime.now(timezone.utc)
    c.execute("INSERT INTO bridge_surfaced(id,user_id,pair_hash,surfaced_at,dismissed) "
              "VALUES(?,?,?,?,?)", ("s1", "local", ph_recent, now.isoformat(), 0))
    c.execute("INSERT INTO bridge_surfaced(id,user_id,pair_hash,surfaced_at,dismissed) "
              "VALUES(?,?,?,?,?)",
              ("s2", "local", ph_dismissed, (now - timedelta(days=99)).isoformat(), 1))
    c.commit()
    cands = [{"pair_hash": ph_recent, "target_id": "WA", "systematicity": 0.9},
             {"pair_hash": ph_dismissed, "target_id": "WB", "systematicity": 0.8},
             {"pair_hash": feedback.pair_hash("WNEW", "WC"), "target_id": "WC",
              "systematicity": 0.7}]
    out = push.dedup(c, cands, "local", cooldown_days=30)
    c.close()
    assert [x["target_id"] for x in out] == ["WC"]  # recent + dismissed dropped, fresh kept
