"""Offline self-check for the RSB thin path — no OpenAlex/Tavily/LLM network needed.

Verifies the two brief ACs that define the product:
  * two-mode synthesis: identical input → John delivers (no trailing question), Joe ends on one;
    the grounded/ungrounded split is present in BOTH (the North Star, enforced in code).
  * KG writer: grounded works become nodes with a domain; a cross-domain edge appears when the
    grounded works span two domains.
"""
from app import db, kg
from app.llm import extract_json
from app.pipeline import Deps, run_turn


def test_extract_json_repairs_truncation():
    # qwen with think:false sometimes drops the final closing brace — must still parse.
    truncated = (
        '{"grounded":[{"text":"x","work_id":"W1"}],"ungrounded":[{"text":"y","kind":"analogy"}],'
        '"trailing_question":"why?"'
    )
    d = extract_json(truncated)
    assert d["grounded"][0]["work_id"] == "W1"
    assert d["trailing_question"] == "why?"
    # fenced + chatter + a dangling string also recover
    assert extract_json('```json\n{"a":1}\n```')["a"] == 1
    assert extract_json('sure!\n{"grounded":[],"ungrounded":[],"trailing_question":"z')["trailing_question"] == "z"


def test_ollama_native_body_carries_generation_cap(monkeypatch):
    # num_predict must land in every ollama-native request — the cap that bounds pathological
    # decode loops (a degenerate generation otherwise runs until the HTTP timeout)
    import httpx

    from app import llm
    from app.config import settings

    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"message": {"content": "ok"}}

    def fake_post(url, json=None, timeout=None, **kw):
        captured["body"] = json
        return _Resp()

    monkeypatch.setattr(httpx, "post", fake_post)
    assert llm.complete([{"role": "user", "content": "hi"}], provider="ollama", model="qwen3.5:27b") == "ok"
    assert captured["body"]["options"]["num_predict"] == settings.llm_num_predict

_CANDS = [
    {"source": "openalex", "work_id": "W1", "title": "Kelly criterion", "snippet": "growth-optimal bet sizing",
     "url": "https://doi/kelly", "domain": "finance", "year": 1956, "authors": [{"name": "John L. Kelly"}]},
    {"source": "openalex", "work_id": "W2", "title": "Small population extinction", "snippet": "variance and absorbing zero",
     "url": "https://doi/eco", "domain": "ecology", "year": 2004, "authors": [{"name": "Jane Doe"}]},
    {"source": "web", "work_id": None, "title": "A blog on investing", "snippet": "start here",
     "url": "https://blog", "domain": "web", "year": None, "authors": []},
]


_EXT = {"schema_tag": "cascade", "skeleton": [{"relation": "CAUSES", "args": ["a", "b"]}],
        "role_bindings": {}, "operator": "mechanism", "goal": "explain",
        "confidence": {k: 0.9 for k in ("schema_tag", "skeleton", "role_bindings", "operator", "goal")},
        "schema_lib_version": "1"}


def _stub_retrieve(query, k, conn):
    return _CANDS


def _stub_complete(messages, **kw):
    # Task 6 two-phase engine: grounded pass wants PROSE with [n] markers; the cross-domain analogy
    # comes from the separate bridge pass. This stub answers every prompt type the engine emits.
    text = messages[-1]["content"]
    if '"lane"' in text:                                     # gate
        return '{"lane":"C","operator":"mechanism","confidence":0.7}'
    if '"near"' in text:                                     # router.route
        return '{"near":["economics"],"far":["ecology"]}'
    if '"query"' in text and "NATIVE" in text:              # router.reframe
        return '{"query":"why do reef systems collapse?"}'
    if '"off_intent"' in text:                              # Fix-B — keep everything
        return '{"off_intent":[]}'
    if '"bridge_claim"' in text or "HYPOTHESIS" in text:    # bridge pass — labeled analogy
        return ('{"bridge_claim":"a small trading account is like a small population",'
                '"ungrounded":[{"text":"a small account behaves like a small population","kind":"analogy"}],'
                '"trailing_question":"Where else does a small, volatile thing hit an absorbing zero?",'
                '"related_followups":["a","b","c"]}')
    # grounded pass: prose grounding W1 (finance) + W2 (ecology) → cross-domain KG edge
    return "Kelly sizing is growth-optimal [1].\n\nSmall populations wink out from variance [2]."


def _deps():
    return Deps(retrieve=_stub_retrieve, complete=_stub_complete,
                extract=lambda t, cn, u: dict(_EXT), thread_conn=lambda: None)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_john_delivers_joe_asks_split_in_both():
    c = _fresh()
    john = run_turn(c, query="how do I start investing in stocks?", mode="john", deps=_deps())
    joe = run_turn(c, query="how do I start investing in stocks?", mode="joe", deps=_deps())

    # distinct terminations (identical input → John delivers, Joe ends on a question)
    assert john["trailing_question"] is None
    assert joe["trailing_question"]

    # grounded (Phase A, segments+citations) + ungrounded analogy (Phase B bridge) present in BOTH
    for t in (john, joe):
        assert len(t["grounded"]) == 2                              # two prose segments
        assert all(seg.get("citations") for seg in t["grounded"])   # each cites a real numbered work
        assert {cit["work_id"] for cit in t["citations"]} == {"W1", "W2"}
        assert any(u["kind"] == "analogy" for u in t["ungrounded"])
    # lane rides along on the answer (gate branches since Phase 3a)
    assert john["lane"] == "C"


def test_grounded_must_map_to_a_real_work():
    c = _fresh()

    def bad_complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"enumerate","confidence":0.9}'
        # model cites a number with no matching numbered source → validator strips it; it never
        # becomes a retained grounded citation.
        return "A claim grounded on nothing [7]."

    turn = run_turn(c, query="q", mode="joe",
                    deps=Deps(retrieve=_stub_retrieve, complete=bad_complete, thread_conn=lambda: None))
    assert turn["citations"] == []  # fabricated [7] never lands as a real grounded citation


def test_kg_grows_with_cross_domain_edge():
    c = _fresh()
    turn = run_turn(c, query="stocks", mode="john", deps=_deps())
    g = turn["graph"]
    kinds = {n["kind"] for n in g["nodes"]}
    assert "topic" in kinds and "work" in kinds
    assert any(n["domain"] == "finance" for n in g["nodes"])
    assert any(e["kind"] == "cross_domain" for e in g["edges"])  # finance↔ecology bridge

    # idempotent: same query again does not duplicate nodes
    before = len(kg.get_graph(c)["nodes"])
    run_turn(c, query="stocks", mode="john", thread_id=turn["thread_id"], deps=_deps())
    assert len(kg.get_graph(c)["nodes"]) == before
