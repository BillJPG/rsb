from app import db, deep, pipeline, r1


def _cand(url, wid=None):
    return {"source": "web" if wid is None else "openalex", "work_id": wid, "title": f"T{url}",
            "snippet": f"snip {url}", "url": url, "domain": "economics", "year": None}


def test_arm_retrieval_joins_top_candidates():
    deps = pipeline.Deps(retrieve=lambda q, k, conn: [_cand("u1", "W1"), _cand("u2", "W2")],
                         complete=lambda m, **kw: "x", extract=None, stream=None,
                         thread_conn=lambda: None)
    c = db.connect(":memory:")
    db.init_db(c)
    out = r1.arm_retrieval("q", deps, c)
    c.close()
    assert "Tu1" in out and "snip u1" in out
    assert "**" not in out  # deformatted


def test_arm_plain_uses_completion():
    out = r1.arm_plain("q", lambda m, **kw: "**Analogy:** like a forest fire")
    assert "Analogy:" in out and "**" not in out


def test_generate_items_three_arms_shuffled_and_blinded():
    def fake_bridge(conn, *, query, evidence, deps, user_id, trace_id, emit):
        return {"claim": f"bridge for {query}", "kind": "analogy"}, None

    monkey = deep._bridge_over_evidence
    deep._bridge_over_evidence = fake_bridge
    try:
        deps = pipeline.Deps(retrieve=lambda q, k, conn: [_cand("u1", "W1")],
                             complete=lambda m, **kw: "plain analogy text",
                             extract=lambda t, c, u: {"schema_tag": "x", "skeleton": []},
                             stream=None, thread_conn=lambda: None)
        c = db.connect(":memory:")
        db.init_db(c)
        items = r1.generate_items(["q1", "q2"], deps, c, seed=1)
        c.close()
    finally:
        deep._bridge_over_evidence = monkey
    assert len(items) == 6  # 2 queries x 3 arms
    assert {it["hidden_arm"] for it in items} == {"bridge", "plain", "retrieval"}
    assert all(it["item_id"] and it["text"] for it in items)
