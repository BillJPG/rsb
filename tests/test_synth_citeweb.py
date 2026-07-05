from app import synth

_CANDS = [
    {"work_id": "W1", "title": "Grounded work", "snippet": "abstract one", "url": "https://doi/1"},
    {
        "work_id": None, "source": "web", "title": "Web page", "snippet": "web blurb",
        "url": "https://x.com"
    },
]


def test_number_candidates_default_only_grounded():
    out = synth.number_candidates(_CANDS)
    assert [c["n"] for c in out] == [1, None]


def test_number_candidates_cite_web_numbers_web_too():
    out = synth.number_candidates(_CANDS, cite_web=True)
    assert [c["n"] for c in out] == [1, 2]


def test_build_grounded_messages_cite_web_allows_web_inline():
    numbered = synth.number_candidates(_CANDS, cite_web=True)
    msg = synth.build_grounded_messages("q", numbered, cite_web=True)[0]["content"]
    assert "[2] Web page" in msg
    assert "never cite the web-context block" not in msg  # web is now citable


def test_parse_grounded_citation_carries_url():
    numbered = synth.number_candidates(_CANDS, cite_web=True)
    parsed = synth.parse_grounded("A claim [2].", numbered)
    assert parsed["citations"][0]["url"] == "https://x.com"
    assert parsed["citations"][0]["work_id"] is None
