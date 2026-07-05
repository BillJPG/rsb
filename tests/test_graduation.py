import json

from app import db, feedback, graduation
from app.config import settings


def _seed_nodes(c, n, tags):
    for i in range(n):
        c.execute("INSERT INTO kg_node(id,user_id,label,kind,domain,schema_tag,created_at) "
                  "VALUES(?,?,?,?,?,?,?)",
                  (f"W{i}", "local", f"n{i}", "work", "econ", tags[i % len(tags)], "t"))
    c.commit()


def _r2(tmp_path, passed):
    p = tmp_path / "r2.json"
    p.write_text(json.dumps({"passed": passed}))
    return str(p)


def test_not_graduated_when_thin_graph(tmp_path):
    c = db.connect(":memory:")
    db.init_db(c)
    _seed_nodes(c, 3, ["a", "b"])  # below N and K
    out = graduation.graduated(c, r2_path=_r2(tmp_path, True))
    c.close()
    assert out["graduated"] is False
    assert out["coverage"]["ok"] is False


def test_graduated_when_all_three_hold(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "grad_min_nodes", 5)
    monkeypatch.setattr(settings, "grad_min_schema_tags", 2)
    c = db.connect(":memory:")
    db.init_db(c)
    _seed_nodes(c, 6, ["a", "b", "c"])                     # 6 nodes, 3 tags -> coverage ok
    for i in range(4):                                     # surprise-useful rate 1.0
        feedback.add(c, pair_hash=f"p{i}", surfaced_in="laneC", surprising=True, useful=True)
    out = graduation.graduated(c, r2_path=_r2(tmp_path, True))
    c.close()
    assert out["graduated"] is True
    assert out["feedback"]["ok"] and out["coverage"]["ok"] and out["r2"]["ok"]


def test_r2_fail_blocks_graduation(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "grad_min_nodes", 5)
    monkeypatch.setattr(settings, "grad_min_schema_tags", 2)
    c = db.connect(":memory:")
    db.init_db(c)
    _seed_nodes(c, 6, ["a", "b"])
    feedback.add(c, pair_hash="p", surfaced_in="laneC", surprising=True, useful=True)
    out = graduation.graduated(c, r2_path=_r2(tmp_path, False))  # CI red
    c.close()
    assert out["graduated"] is False and out["r2"]["ok"] is False


def test_missing_r2_degrades_to_not_passed():
    c = db.connect(":memory:")
    db.init_db(c)
    out = graduation.graduated(c, r2_path="/no/such/file.json")
    c.close()
    assert out["r2"]["passed"] is False and out["graduated"] is False


def test_feedback_leg_is_user_scoped(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "grad_min_nodes", 1)
    monkeypatch.setattr(settings, "grad_min_schema_tags", 1)
    c = db.connect(":memory:")
    db.init_db(c)
    # alice: 1 node + a surprising+useful bridge; bob: 1 node, no good feedback
    c.execute("INSERT INTO kg_node(id,user_id,label,kind,domain,schema_tag,created_at) "
              "VALUES('na','alice','n','topic','e','cascade','t')")
    c.execute("INSERT INTO kg_node(id,user_id,label,kind,domain,schema_tag,created_at) "
              "VALUES('nb','bob','n','topic','e','cascade','t')")
    c.commit()
    feedback.add(c, pair_hash="p", surfaced_in="push", user_id="alice",
                 surprising=True, useful=True)
    r2 = tmp_path / "r2.json"; r2.write_text('{"passed": true}')
    alice = graduation.graduated(c, "alice", r2_path=str(r2))
    bob = graduation.graduated(c, "bob", r2_path=str(r2))
    c.close()
    assert alice["feedback"]["surprise_useful_rate"] == 1.0 and alice["graduated"] is True
    assert bob["feedback"]["surprise_useful_rate"] == 0.0 and bob["graduated"] is False
