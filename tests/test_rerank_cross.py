from app import rerank


def test_apply_cross_reorders_top_by_score():
    cands = [{"snippet": s} for s in ["p0", "p1", "p2"]]
    order = [0, 1, 2]
    # cross says p2 (idx 2) is best, then p0, then p1
    def cross(query, passages):
        return (
            {"p0": 0.5, "p1": 0.1, "p2": 0.9}[passages[0]]
            if len(passages) == 1
            else [{"p0": 0.5, "p1": 0.1, "p2": 0.9}[p] for p in passages]
        )

    new = rerank._apply_cross("q", cands, order, cross)
    assert new[0] == 2 and new[1] == 0 and new[2] == 1


def test_make_cross_returns_none_without_flashrank(monkeypatch):
    monkeypatch.setattr(rerank, "_import_flashrank", lambda: None)
    assert rerank.make_cross() is None
