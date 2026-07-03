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


def _stub_retrieve(query, k, conn):
    return _CANDS


def _stub_complete(messages, **kw):
    text = messages[-1]["content"]
    if '"lane"' in text:  # gate prompt
        return '{"lane":"C","operator":"mechanism","confidence":0.7}'
    return (
        '{"grounded":[{"text":"Kelly sizing is growth-optimal","work_id":"W1"},'
        '{"text":"small populations wink out from variance","work_id":"W2"}],'
        '"ungrounded":[{"text":"a small trading account is like a small population","kind":"analogy"}],'
        '"trailing_question":"Where else does a small, volatile thing hit an absorbing zero?"}'
    )


def _deps():
    return Deps(retrieve=_stub_retrieve, complete=_stub_complete)


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_john_delivers_joe_asks_split_in_both():
    c = _fresh()
    john = run_turn(c, query="how do I start investing in stocks?", mode="john", deps=_deps())
    joe = run_turn(c, query="how do I start investing in stocks?", mode="joe", deps=_deps())

    # distinct terminations
    assert john["trailing_question"] is None
    assert joe["trailing_question"]

    # grounded/ungrounded split present in BOTH
    for turn in (john, joe):
        assert len(turn["grounded"]) == 2
        assert all(g["work_id"] and g.get("cite") for g in turn["grounded"])
        assert len(turn["ungrounded"]) == 1
        assert turn["ungrounded"][0]["kind"] == "analogy"
    # lane rides along on the answer (gate branches since Phase 3a)
    assert john["lane"] == "C"


def test_grounded_must_map_to_a_real_work():
    c = _fresh()

    def bad_complete(messages, **kw):
        if '"lane"' in messages[-1]["content"]:
            return '{"lane":"A","operator":"enumerate","confidence":0.5}'
        # model tries to ground a claim on a work_id that was never retrieved → must be dropped
        return '{"grounded":[{"text":"made up","work_id":"W999"}],"ungrounded":[],"trailing_question":null}'

    turn = run_turn(c, query="q", mode="joe", deps=Deps(retrieve=_stub_retrieve, complete=bad_complete))
    assert turn["grounded"] == []  # unmatched work_id never lands in grounded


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
