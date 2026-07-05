from app import rerank


def test_cosine_basic():
    assert rerank.cosine([1, 0], [1, 0]) == 1.0
    assert rerank.cosine([1, 0], [0, 1]) == 0.0


def test_rrf_rewards_agreement():
    # idx 0 top of both rankings -> highest fused score
    fused = rerank.rrf([[0, 1, 2], [0, 2, 1]])
    assert fused[0] > fused[1] and fused[0] > fused[2]


def test_dedup_keeps_first_per_url():
    cs = [
        {"url": "u1", "title": "a"},
        {"url": "u1", "title": "b"},
        {"url": "u2", "title": "c"},
    ]
    out = rerank.dedup_by_url(cs)
    assert [c["title"] for c in out] == ["a", "c"]


def test_rerank_orders_by_query_similarity():
    cands = [
        {"url": "u1", "title": "far", "snippet": "unrelated"},
        {"url": "u2", "title": "near", "snippet": "the query topic"},
    ]
    # fake embed: dim-0 = "is it the near doc"; query aligns with u2
    vecs = {
        "the query": [1.0, 0.0],
        "unrelated": [0.0, 1.0],
        "the query topic": [1.0, 0.0],
    }

    def fake_embed(texts):
        return [vecs.get(t, [0.0, 0.0]) for t in texts]

    out = rerank.rerank("the query", cands, embed=fake_embed, k_out=2)
    assert out[0]["url"] == "u2"
    assert "rerank" in out[0] and out[0]["rerank"]["rank"] == 0


def test_rerank_degrades_to_provider_order_on_embed_failure():
    cands = [{"url": f"u{i}", "title": t, "snippet": t} for i, t in enumerate(["a", "b", "c"])]
    def boom(texts):
        raise RuntimeError("embed down")
    out = rerank.rerank("q", cands, embed=boom, k_out=2)
    assert [c["url"] for c in out] == ["u0", "u1"]  # provider order, truncated to k_out
    assert "rerank" not in out[0]                    # no fabricated scores
