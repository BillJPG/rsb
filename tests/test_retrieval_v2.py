"""B4 v2: normalized TTL cache; frame-conditioned candidates; Fix-B drops off-intent, never far-domain."""
import json
from datetime import datetime, timedelta, timezone

from app import db, fixb, openalex, retrieve


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_cache_key_is_normalized_and_ttl_expires(monkeypatch):
    c = _fresh()
    calls = {"n": 0}

    def fake_fetch(conn, service, request, do_fetch):
        calls["n"] += 1
        return [{"id": "https://openalex.org/W1", "display_name": "T", "publication_year": 2000,
                 "doi": None, "primary_topic": {"field": {"display_name": "Economics"}},
                 "abstract_inverted_index": {"x": [0]}, "authorships": []}]

    monkeypatch.setattr(openalex.fixtures, "fetch", fake_fetch)
    openalex.search("Kelly  Criterion", 5, conn=c)
    openalex.search("kelly criterion", 5, conn=c)          # normalized → cache hit, no second fetch
    assert calls["n"] == 1
    # age the row past the TTL → miss → refetch
    old = (datetime.now(timezone.utc) - timedelta(days=8)).isoformat()
    c.execute("UPDATE openalex_cache SET ts=?", (old,))
    c.commit()
    openalex.search("kelly criterion", 5, conn=c)
    assert calls["n"] == 2


def test_search_strips_question_mark(monkeypatch):
    # OpenAlex 400s on a literal '?' in the search param — Lane-C queries are exactly "why ...?"
    # phrasing, so this silently zeroed grounded citations on that lane (live smoke 2026-07-04).
    c = _fresh()
    captured = {}

    def fake_fetch(conn, service, request, do_fetch):
        captured["search"] = request["search"]
        return []

    monkeypatch.setattr(openalex.fixtures, "fetch", fake_fetch)
    openalex.search("why do communities collapse?", 5, conn=c)
    assert "?" not in captured["search"]


def test_frame_candidates_are_tagged(monkeypatch):
    c = _fresh()
    monkeypatch.setattr(openalex, "search", lambda q, k, conn=None: [
        {"source": "openalex", "work_id": "W9", "title": q, "snippet": "s", "url": "u",
         "domain": "Ecology", "year": 2001, "authors": []}])
    out = retrieve.frame_candidates([{"domain": "ecology", "query": "niche collapse"}], 4, c)
    assert out[0]["conditioning"] == "frame" and out[0]["frame_domain"] == "ecology"


def test_blend_candidates_are_base(monkeypatch):
    monkeypatch.setattr(retrieve.openalex, "search", lambda q, k, conn=None: [
        {"source": "openalex", "work_id": "W1", "title": "t", "snippet": "s", "url": "u",
         "domain": "Economics", "year": 2000, "authors": []}])
    monkeypatch.setattr(retrieve.tavily, "search", lambda q, k=5, conn=None: [])
    out = retrieve.blend("q", 4, None)
    assert all(cand["conditioning"] == "base" for cand in out)


_CANDS = [
    {"work_id": "W1", "title": "On-intent economics", "snippet": "answers the mechanism", "domain": "Economics"},
    {"work_id": "W2", "title": "Off-intent listicle", "snippet": "10 fun facts", "domain": "Economics"},
    {"work_id": "W3", "title": "On-intent ecology (far domain)", "snippet": "same mechanism in reefs", "domain": "Ecology"},
]


def test_fixb_drops_off_intent_keeps_far_domain():
    def complete(messages, **kw):
        assert "Off-intent listicle" in messages[-1]["content"]
        return '{"off_intent": [1]}'   # 0-based index of W2

    kept, dropped = fixb.relevance_gate("why do bubbles pop", "mechanism", list(_CANDS), complete)
    assert [c["work_id"] for c in kept] == ["W1", "W3"]     # far-domain W3 SURVIVES (spec negative AC)
    assert dropped[0]["work_id"] == "W2"


def test_fixb_degrades_open_on_error(caplog):
    def boom(messages, **kw):
        raise RuntimeError("llm down")

    with caplog.at_level("WARNING", logger="rsb.fixb"):
        kept, dropped = fixb.relevance_gate("q", "mechanism", list(_CANDS), boom)
    assert len(kept) == 3 and dropped == []                 # degrade OPEN, never starve retrieval
    assert "fixb" in caplog.text.lower() or "relevance" in caplog.text.lower()


def test_fixb_never_drops_all(monkeypatch):
    def overzealous(messages, **kw):
        return '{"off_intent": [0, 1, 2]}'

    kept, dropped = fixb.relevance_gate("q", "mechanism", list(_CANDS), overzealous)
    assert len(kept) >= 1                                   # guard: the gate may not empty the set
