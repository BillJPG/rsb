from app import db, pipeline

_CANDS = [
    {"source": "openalex", "work_id": "W1", "title": "A", "snippet": "a", "url": "u1",
     "year": 2020},
    {"source": "openalex", "work_id": "W2", "title": "B", "snippet": "b", "url": "u2",
     "year": 2021},
]


def test_rerank_deps_called_and_reorders():
    calls = {}

    def fake_rerank(query, cands, conn):
        calls["n_in"] = len(cands)
        return list(reversed(cands))  # deterministic reorder

    deps = pipeline.Deps(
        retrieve=lambda q, k, conn: [dict(c) for c in _CANDS],
        complete=lambda messages, **kw: "Claim [1].",
        extract=None, stream=None, thread_conn=lambda: None, rerank=fake_rerank,
    )
    c = db.connect(":memory:")
    db.init_db(c)
    r = pipeline.run_turn(c, query="q", mode="john", provider="ollama", model="m", deps=deps)
    c.close()
    assert calls["n_in"] == 2
    # after reversal, W2 is candidate 1 -> its title leads the numbered set
    assert r["citations"][0]["work_id"] == "W2"
