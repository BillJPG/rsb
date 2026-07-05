from app import r1


def _items():
    return [{"item_id": "a", "query": "q", "text": "t", "hidden_arm": "bridge"},
            {"item_id": "b", "query": "q", "text": "t", "hidden_arm": "plain"}]


def _r(s, v, u):
    return {"surprise": s, "validity": v, "usefulness": u}


def test_score_arm_means_and_surprise_useful():
    ratings = {
        "a": {"r1": _r(5, 4, 5), "r2": _r(5, 4, 4), "r3": _r(4, 5, 5)},  # bridge: surprising+useful
        "b": {"r1": _r(2, 4, 2), "r2": _r(2, 4, 2), "r3": _r(3, 3, 2)},  # plain: dull
    }
    out = r1.score(_items(), ratings)
    assert round(out["arms"]["bridge"]["surprise"], 2) == round((5 + 5 + 4) / 3, 2)
    assert out["arms"]["bridge"]["n"] == 1
    # bridge item mean surprise (14/3=4.67>=4) AND usefulness (14/3=4.67>=4) -> 1.0 rate
    assert out["surprise_useful_rate"]["bridge"] == 1.0
    assert out["surprise_useful_rate"]["plain"] == 0.0


def test_score_flags_low_alpha():
    # raters wildly disagree on surprise for both items -> low alpha -> flagged
    ratings = {
        "a": {"r1": _r(1, 4, 4), "r2": _r(5, 4, 4), "r3": _r(1, 4, 4)},
        "b": {"r1": _r(5, 4, 4), "r2": _r(1, 4, 4), "r3": _r(5, 4, 4)},
    }
    out = r1.score(_items(), ratings)
    assert "surprise" in out["flags"]        # α<0.6 on surprise
    assert "validity" not in out["flags"]    # perfect agreement on validity


def test_score_excludes_malformed_and_reports_n():
    ratings = {"a": {"r1": {"surprise": 5}, "r2": _r(4, 4, 4)}}  # r1 missing keys
    out = r1.score(_items(), ratings)
    assert out["n_rated"] >= 1
    assert out["invalid"]  # the malformed rater rating was flagged
