from app import db, deep, pipeline


def _cand(url, wid=None):
    return {"source": "web" if wid is None else "openalex", "work_id": wid, "title": url,
            "snippet": f"snip {url}", "url": url, "domain": "web", "year": None}


def _deps(retrieve, complete, enrich=None, decompose=None):
    return pipeline.Deps(retrieve=retrieve, complete=complete, extract=None, stream=None,
                         thread_conn=lambda: None, enrich=enrich, decompose=decompose)


def test_research_loops_until_reflect_sufficient():
    rounds_seen = []

    def fake_retrieve(q, k, conn):
        rounds_seen.append(q)
        return [_cand(f"u-{q}")]

    replies = iter([
        '{"sufficient": false, "new_queries": ["round two query"]}',
        '{"sufficient": true, "new_queries": []}',
        "Report [1].",
    ])

    def fake_complete(m, **kw):
        return next(replies)

    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="main q", deps=_deps(fake_retrieve, fake_complete),
                      provider="ollama", model="m")
    c.close()
    assert r["rounds"] == 2
    assert "main q" in rounds_seen and "round two query" in rounds_seen
    assert r["n_sources"] == 2  # u-main q + u-round two query, deduped


def test_research_hard_round_cap(monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "deep_max_rounds", 2)

    def fake_retrieve(q, k, conn):
        return [_cand(f"u-{q}")]

    # reflect ALWAYS says insufficient — the cap must stop it anyway
    def fake_complete(m, **kw):
        return '{"sufficient": false, "new_queries": ["again"]}'

    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="q", deps=_deps(fake_retrieve, fake_complete),
                      provider="ollama", model="m")
    c.close()
    assert r["rounds"] == 2  # capped, not infinite


def test_research_source_budget(monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "deep_max_sources", 3)

    def fake_retrieve(q, k, conn):
        return [_cand(f"u-{q}-{i}") for i in range(5)]  # 5 per query

    def fake_complete(m, **kw):
        return '{"sufficient": false, "new_queries": ["more"]}'

    c = db.connect(":memory:")
    db.init_db(c)
    r = deep.research(c, query="q", deps=_deps(fake_retrieve, fake_complete),
                      provider="ollama", model="m")
    c.close()
    assert r["n_sources"] <= 3


def test_research_uses_enrich_when_wired():
    enriched = {"n": 0}

    def fake_enrich(q, cands, conn):
        enriched["n"] += len(cands)
        return [{**c, "enriched": True} for c in cands]

    c = db.connect(":memory:")
    db.init_db(c)
    deep.research(c, query="q",
                  deps=_deps(lambda q, k, conn: [_cand("u1")],
                             lambda m, **kw: '{"sufficient": true, "new_queries": []}',
                             enrich=fake_enrich),
                  provider="ollama", model="m")
    c.close()
    assert enriched["n"] >= 1


def test_research_urlless_evidence_never_swapped():
    # two url-less candidates must NOT collapse into one via the enrich merge
    def fake_retrieve(q, k, conn):
        return [
            {"source": "web", "work_id": None, "title": "A", "snippet": "sa",
             "url": None, "domain": "web", "year": None},
            {"source": "web", "work_id": None, "title": "B", "snippet": "sb",
             "url": None, "domain": "web", "year": None},
        ]

    def fake_enrich(q, cands, conn):
        return [{**c, "snippet": f"ENRICHED {c['title']}", "enriched": True}
                for c in cands]

    c = db.connect(":memory:")
    db.init_db(c)
    complete = lambda m, **kw: '{"sufficient": true, "new_queries": []}'
    r = deep.research(c, query="q", deps=_deps(fake_retrieve, complete,
                                               enrich=fake_enrich),
                      provider="ollama", model="m")
    c.close()
    # url-less items keep their ORIGINAL (un-enriched) dicts — no collapse/swap
    assert r["n_sources"] == 2
