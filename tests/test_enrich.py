from app import fetch


def test_enrich_replaces_snippet_with_best_span(monkeypatch):
    pages = {"u1": ("off topic stuff\n\n" + "the exact answer " * 30)}
    monkeypatch.setattr(fetch, "fetch_page", lambda url, conn=None: pages.get(url))
    vecs = {"q": [1.0, 0.0], "off topic stuff": [0.0, 1.0]}

    def fake_embed(texts):
        return [vecs.get(t, [0.9, 0.1]) for t in texts]  # any 'exact answer' span ~ query

    cands = [{"url": "u1", "snippet": "old snip", "title": "t"}]
    out = fetch.enrich("q", cands, embed=fake_embed)
    assert out[0]["enriched"] is True
    assert "exact answer" in out[0]["snippet"]
    assert len(out[0]["snippet"]) <= 800


def test_enrich_degrades_on_fetch_failure(monkeypatch):
    monkeypatch.setattr(fetch, "fetch_page", lambda url, conn=None: None)
    cands = [{"url": "u1", "snippet": "old snip"}]
    out = fetch.enrich("q", cands, embed=lambda t: [[1.0]] * len(t))
    assert out[0]["snippet"] == "old snip"
    assert "enriched" not in out[0]


def test_enrich_degrades_on_embed_failure(monkeypatch):
    monkeypatch.setattr(fetch, "fetch_page", lambda url, conn=None: "some\n\ncontent here")

    def boom(texts):
        raise RuntimeError("embed down")

    cands = [{"url": "u1", "snippet": "old snip"}]
    out = fetch.enrich("q", cands, embed=boom)
    assert out[0]["snippet"] == "old snip"


def test_enrich_only_touches_first_k(monkeypatch):
    monkeypatch.setattr(fetch, "fetch_page", lambda url, conn=None: "fresh\n\ntext body")
    cands = [{"url": f"u{i}", "snippet": f"s{i}"} for i in range(4)]
    out = fetch.enrich("q", cands, embed=lambda t: [[1.0]] * len(t), k=2)
    assert sum(1 for c in out if c.get("enriched")) == 2
    assert out[2]["snippet"] == "s2" and out[3]["snippet"] == "s3"
