import json
from app import contextualize, db


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    # Create a default thread for testing
    c.execute("INSERT INTO thread(id, created_at) VALUES(?, ?)", ("t1", "2026-01-01T00:00:00"))
    c.commit()
    return c


def _seed_turn(conn, tid, q, answer, ts):
    import uuid
    conn.execute("INSERT INTO message(id,thread_id,role,content,created_at,user_id) VALUES(?,?,?,?,?,?)",
                 (str(uuid.uuid4()), tid, "user", q, ts + "1", "local"))
    conn.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), tid, "assistant", None,
         json.dumps({"segments": [{"text": answer, "citations": []}], "citations": []}),
         ts + "2", "local"))
    conn.commit()


def test_load_history_empty_for_new_thread():
    c = _fresh()
    assert contextualize.load_history(c, None) == []
    assert contextualize.load_history(c, "nope") == []


def test_load_history_returns_recent_turns_newest_last():
    c = _fresh()
    _seed_turn(c, "t1", "what is depression?", "Depression is a mood disorder.", "2026-01-01T00:00:0")
    _seed_turn(c, "t1", "what causes it?", "Genetic and environmental factors.", "2026-01-01T00:01:0")
    h = contextualize.load_history(c, "t1", k=3)
    assert [x["query"] for x in h] == ["what is depression?", "what causes it?"]
    assert "mood disorder" in h[0]["topic"]


def test_load_history_caps_at_k():
    c = _fresh()
    for i in range(5):
        _seed_turn(c, "t1", f"q{i}", f"a{i}", f"2026-01-01T00:0{i}:0")
    h = contextualize.load_history(c, "t1", k=2)
    assert [x["query"] for x in h] == ["q3", "q4"]


def test_looks_contextual_detects_back_references():
    for q in [
        "Where else might this same structure show up?",
        "What's a related question worth exploring next?",
        "How does that apply here?",
        "Tell me more about it",
    ]:
        assert contextualize.looks_contextual(q) is True


def test_looks_contextual_false_for_standalone():
    for q in [
        "What is the diathesis-stress model of depression?",
        "How do coral reefs bleach under thermal stress?",
        "Explain NSGA-II crowding distance",
    ]:
        assert contextualize.looks_contextual(q) is False
