"""B5 pass 1: numbered citations, prose parsing, integrity validator (orphans dropped + logged)."""
from app import db, synth, validator

_CANDS = [
    {"source": "openalex", "work_id": "W1", "title": "Kelly criterion", "snippet": "s", "url": "u",
     "domain": "finance", "year": 1956, "authors": [], "doi": "10.1/kelly", "conditioning": "base"},
    {"source": "web", "work_id": None, "title": "A blog", "snippet": "s", "url": "https://b",
     "domain": "web", "year": None, "authors": [], "conditioning": "base"},
    {"source": "openalex", "work_id": "W2", "title": "Ruin theory", "snippet": "s", "url": "u2",
     "domain": "mathematics", "year": 2004, "authors": [], "doi": None, "conditioning": "base"},
]


def test_numbering_skips_web():
    numbered = synth.number_candidates(_CANDS)
    assert [(c.get("n"), c["work_id"]) for c in numbered if c.get("n")] == [(1, "W1"), (2, "W2")]
    assert all(c.get("n") is None for c in numbered if c["source"] == "web")


def test_prompt_carries_numbered_sources_and_forbids_web_citation():
    numbered = synth.number_candidates(_CANDS)
    msgs = synth.build_grounded_messages("how to size bets", numbered)
    p = msgs[-1]["content"]
    assert "[1] Kelly criterion" in p and "[2] Ruin theory" in p
    assert "A blog" in p                          # web context present…
    assert "[3]" not in p                          # …but never numbered


def test_parse_grounded_segments_and_retained_citations():
    numbered = synth.number_candidates(_CANDS)
    prose = "Kelly sizing is growth-optimal [1].\n\nSmall accounts face ruin risk [2] as shown [1]."
    out = synth.parse_grounded(prose, numbered)
    assert out["grounded"][0]["citations"] == [1]
    assert sorted(out["grounded"][1]["citations"]) == [1, 2]
    assert {c["n"] for c in out["citations"]} == {1, 2}
    assert out["citations"][0]["work_id"] == "W1" and out["citations"][0]["doi"] == "10.1/kelly"


def test_validator_drops_orphan_markers_and_logs():
    c = db.connect(":memory:")
    db.init_db(c)
    numbered = synth.number_candidates(_CANDS)
    parsed = synth.parse_grounded("Claim [1]. Fabricated [7].", numbered)
    cleaned = validator.clean(parsed, conn=c)
    joined = " ".join(seg["text"] for seg in cleaned["grounded"])
    assert "[7]" not in joined and "[1]" in joined                 # orphan removed, real kept
    row = c.execute("SELECT kind, detail FROM citation_integrity_log").fetchone()
    assert row["kind"] == "orphan_marker" and "7" in row["detail"]


def test_validator_never_raises_on_empty():
    assert validator.clean({"grounded": [], "citations": []}) == {"grounded": [], "citations": []}
