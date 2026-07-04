import json
import uuid as _uuid
from app import contextualize, db
from app import trace as _trace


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


def test_condense_passthrough_when_no_history():
    calls = []
    def complete(messages, **kw):
        calls.append(messages)
        return "SHOULD NOT BE USED"
    out = contextualize.condense([], "Where else does this show up?", complete)
    assert out == "Where else does this show up?"
    assert calls == []  # zero LLM calls on a first turn


def test_condense_passthrough_when_query_standalone():
    calls = []
    def complete(messages, **kw):
        calls.append(messages)
        return "x"
    hist = [{"query": "what is depression?", "topic": "a mood disorder"}]
    out = contextualize.condense(hist, "What is bipolar disorder?", complete)
    assert out == "What is bipolar disorder?"
    assert calls == []  # standalone query skips the LLM even with history


def test_condense_rewrites_contextual_query():
    def complete(messages, **kw):
        return "In what other domains does the structure of depression appear?"
    hist = [{"query": "what is the structure of depression?", "topic": "diathesis-stress model"}]
    out = contextualize.condense(hist, "Where else might this same structure show up?", complete)
    assert "depression" in out.lower()


def test_condense_degrades_to_raw_on_llm_failure():
    def complete(messages, **kw):
        raise RuntimeError("model down")
    hist = [{"query": "what is depression?", "topic": "a mood disorder"}]
    raw = "Where else might this same structure show up?"
    assert contextualize.condense(hist, raw, complete) == raw


def test_load_history_includes_schema_tag_from_extract_trace():
    c = _fresh()  # _fresh() already seeds thread 't1' (FK)
    trace_id = "tr-tip-1"
    c.execute("INSERT INTO message(id,thread_id,role,content,created_at,user_id) VALUES(?,?,?,?,?,?)",
              (str(_uuid.uuid4()), "t1", "user", "why do markets crash?", "2026-01-01T00:00:01", "local"))
    c.execute(
        "INSERT INTO message(id,thread_id,role,content,grounded_json,trace_id,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (str(_uuid.uuid4()), "t1", "assistant", None,
         json.dumps({"segments": [{"text": "Crashes cascade past a threshold.", "citations": []}],
                     "citations": []}),
         trace_id, "2026-01-01T00:00:02", "local"))
    c.commit()
    _trace.record(c, trace_id, "extract", output={"schema_tag": "tipping-point", "skeleton": []})
    h = contextualize.load_history(c, "t1", k=3)
    assert h[-1]["schema_tag"] == "tipping-point"
    assert "threshold" in h[-1]["topic"]  # existing topic field unchanged


def test_load_history_schema_tag_none_without_trace():
    c = _fresh()
    _seed_turn(c, "t1", "q one", "an answer", "2026-01-01T00:00:0")
    h = contextualize.load_history(c, "t1")
    assert h[-1]["schema_tag"] is None  # no trace_id / no extract span → None, no crash


def test_condense_degrades_on_malformed_history_entry():
    def complete(messages, **kw):
        return "should not matter"
    # history entry missing the "topic" key must NOT raise — degrade to the raw query
    raw = "What about that structure?"
    out = contextualize.condense([{"query": "what is depression?"}], raw, complete)
    assert out == raw


def test_condense_prompt_includes_schema_tag():
    captured = {}
    def complete(messages, **kw):
        captured["content"] = messages[-1]["content"]
        return "Where else does a tipping-point threshold structure appear?"
    hist = [{"query": "why do markets crash?", "topic": "crashes cascade past a threshold",
             "schema_tag": "tipping-point"}]
    out = contextualize.condense(hist, "Where else might this same structure show up?", complete)
    assert "tipping-point" in captured["content"]  # the structure label reached the model
    assert out == "Where else does a tipping-point threshold structure appear?"


def test_condense_tolerates_missing_schema_tag():
    # backward compat: a history dict WITHOUT a schema_tag key (older/hand-built callers) must work
    captured = {}
    def complete(messages, **kw):
        captured["content"] = messages[-1]["content"]
        return "rewritten"
    hist = [{"query": "why do markets crash?", "topic": "crashes cascade"}]
    out = contextualize.condense(hist, "Where else does that show up?", complete)
    assert "n/a" in captured["content"]  # missing structure renders as n/a — no KeyError
    assert out == "rewritten"
