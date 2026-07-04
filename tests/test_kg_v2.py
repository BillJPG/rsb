"""B7: topic nodes carry schema_tag/skeleton/schema_lib_version; upsert stays idempotent."""
import json

from app import db, kg

_CANDS = [{"source": "openalex", "work_id": "W1", "title": "T", "snippet": "s",
           "url": "u", "domain": "finance", "year": 2000, "authors": []}]
_GROUNDED = [{"text": "t", "work_id": "W1", "cite": "c", "url": "u", "domain": "finance"}]
_EXT = {"schema_tag": "cascade", "skeleton": [{"relation": "CAUSES", "args": ["a", "b"]}],
        "role_bindings": {}, "operator": "mechanism", "goal": "explain",
        "confidence": {"operator": 0.9, "goal": 0.9}, "schema_lib_version": "1"}


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_topic_node_carries_schema_fields():
    c = _fresh()
    kg.write_turn(c, "th1", "why do crashes cascade", _GROUNDED, _CANDS, extraction=_EXT)
    g = kg.get_graph(c, "th1")
    topic = [n for n in g["nodes"] if n["kind"] == "topic"][0]
    assert topic["schema_tag"] == "cascade"
    assert topic["schema_lib_version"] == "1"
    assert json.loads(topic["skeleton_json"])[0]["relation"] == "CAUSES"


def test_no_extraction_writes_null_fields_and_stays_idempotent():
    c = _fresh()
    kg.write_turn(c, "th1", "q", _GROUNDED, _CANDS, extraction=None)
    topic = [n for n in kg.get_graph(c, "th1")["nodes"] if n["kind"] == "topic"][0]
    assert topic["schema_tag"] is None
    # re-run WITH an extraction: same node id, fields refreshed, no duplicates
    kg.write_turn(c, "th1", "q", _GROUNDED, _CANDS, extraction=_EXT)
    nodes = kg.get_graph(c, "th1")["nodes"]
    topics = [n for n in nodes if n["kind"] == "topic"]
    assert len(topics) == 1 and topics[0]["schema_tag"] == "cascade"


def test_empty_skeleton_is_stored_as_empty_list_not_null():
    c = _fresh()
    ext = {**_EXT, "schema_tag": "other", "skeleton": []}
    kg.write_turn(c, "th1", "q", _GROUNDED, _CANDS, extraction=ext)
    topic = [n for n in kg.get_graph(c, "th1")["nodes"] if n["kind"] == "topic"][0]
    assert topic["skeleton_json"] == "[]"      # ran-and-found-nothing is a fact, not a NULL
    assert topic["schema_tag"] == "other"


def test_pipeline_passes_extraction_through():
    from app.pipeline import Deps, run_turn

    def stub_complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"C","operator":"mechanism","confidence":0.9}'
        return ('{"grounded":[{"text":"t","work_id":"W1"}],'
                '"ungrounded":[],"trailing_question":null}')

    c = _fresh()
    run_turn(c, query="why", mode="john",
             deps=Deps(retrieve=lambda q, k, cn: _CANDS, complete=stub_complete,
                       extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None))
    row = c.execute("SELECT schema_tag FROM kg_node WHERE kind='topic'").fetchone()
    assert row["schema_tag"] == "cascade"


def test_then_asked_links_consecutive_topics():
    c = _fresh()
    kg.write_turn(c, "th1", "why do crashes cascade", _GROUNDED, _CANDS, extraction=_EXT)
    kg.write_turn(c, "th1", "how do reefs bleach", _GROUNDED, _CANDS, extraction=_EXT)
    g = kg.get_graph(c, "th1")
    then = [e for e in g["edges"] if e["kind"] == "then_asked"]
    assert len(then) == 1
    topics = {n["label"]: n["id"] for n in g["nodes"] if n["kind"] == "topic"}
    assert then[0]["source"] == topics["why do crashes cascade"]
    assert then[0]["target"] == topics["how do reefs bleach"]


def test_first_turn_has_no_then_asked_edge():
    c = _fresh()
    kg.write_turn(c, "th1", "why do crashes cascade", _GROUNDED, _CANDS, extraction=_EXT)
    g = kg.get_graph(c, "th1")
    assert [e for e in g["edges"] if e["kind"] == "then_asked"] == []


def test_then_asked_is_idempotent_on_reask():
    c = _fresh()
    kg.write_turn(c, "th1", "q one", _GROUNDED, _CANDS, extraction=_EXT)
    kg.write_turn(c, "th1", "q two", _GROUNDED, _CANDS, extraction=_EXT)
    kg.write_turn(c, "th1", "q two", _GROUNDED, _CANDS, extraction=_EXT)  # re-ask, same topic id
    g = kg.get_graph(c, "th1")
    then = [e for e in g["edges"] if e["kind"] == "then_asked"]
    assert len(then) == 1
