from app import deep


def test_reflect_insufficient_returns_new_queries():
    reply = '{"sufficient": false, "new_queries": ["gap one", "gap two", "", "gap three", "gap4"]}'
    out = deep.reflect("q", ["[1] title — snip"], lambda m, **kw: reply)
    assert out["sufficient"] is False
    assert out["new_queries"] == ["gap one", "gap two", "gap three"]  # blanks dropped, capped 3


def test_reflect_sufficient_stops():
    out = deep.reflect("q", [], lambda m, **kw: '{"sufficient": true, "new_queries": []}')
    assert out == {"sufficient": True, "new_queries": []}


def test_reflect_failure_is_honest_stop():
    def boom(m, **kw):
        raise RuntimeError("down")

    assert deep.reflect("q", [], boom) == {"sufficient": True, "new_queries": []}
    out = deep.reflect("q", [], lambda m, **kw: "garbage not json")
    assert out == {"sufficient": True, "new_queries": []}
