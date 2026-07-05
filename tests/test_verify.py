from app import verify


_SEGS = [{"text": "Dropout prevents co-adaptation of neurons [1].", "citations": [1]},
         {"text": "It also speeds training [2].", "citations": [2]}]
_CITES = [{"n": 1, "title": "Dropout", "url": "u1"}, {"n": 2, "title": "Speed", "url": "u2"}]
_CANDS = [{"n": 1, "snippet": "Dropout prevents neuron co-adaptation."},
          {"n": 2, "snippet": "A paper about unrelated hardware."}]


def test_judge_one_parses_verdict():
    assert verify.judge_one("c", "p", lambda m, **kw: "SUPPORTED") == "supported"
    assert verify.judge_one("c", "p", lambda m, **kw: "the answer is partial here") == "partial"
    assert verify.judge_one("c", "p", lambda m, **kw: "garbage") == "unknown"


def test_judge_one_exception_is_unknown():
    def boom(m, **kw):
        raise RuntimeError("down")
    assert verify.judge_one("c", "p", boom) == "unknown"


def test_verify_citations_scores_faithfulness():
    def judge(m, **kw):
        # supports [1] (matching), unsupported [2] (unrelated hardware)
        return "supported" if "co-adaptation" in m[0]["content"] else "unsupported"
    out = verify.verify_citations(_SEGS, _CITES, _CANDS, judge)
    verdicts = {mk["n"]: mk["verdict"] for mk in out["markers"]}
    assert verdicts == {1: "supported", 2: "unsupported"}
    assert out["faithfulness"] == 0.5  # 1 of 2 supported


def test_verify_citations_ignores_unknown_in_fraction():
    def judge(m, **kw):
        return "supported" if "co-adaptation" in m[0]["content"] else "explode-garbage"
    out = verify.verify_citations(_SEGS, _CITES, _CANDS, judge)
    assert out["faithfulness"] == 1.0  # [2] is unknown -> excluded; [1] supported -> 1/1


def test_verify_citations_empty():
    result = verify.verify_citations([], [], [], lambda m, **kw: "x")
    assert result == {"markers": [], "faithfulness": 1.0}
