from app import decompose


def test_decompose_returns_capped_subqueries():
    reply = (
        '{"sub_queries": ["aspect one", "aspect two", "aspect three", '
        '"aspect four"]}'
    )
    out = decompose.decompose("big question", lambda m, **kw: reply)
    assert out == ["aspect one", "aspect two", "aspect three"]  # capped at 3


def test_decompose_drops_original_and_blanks():
    reply = '{"sub_queries": ["big question", "", "  ", "real aspect"]}'
    out = decompose.decompose("big question", lambda m, **kw: reply)
    assert out == ["real aspect"]


def test_decompose_parse_failure_returns_empty():
    out = decompose.decompose("q", lambda m, **kw: "not json at all")
    assert out == []


def test_decompose_llm_exception_returns_empty():
    def boom(m, **kw):
        raise RuntimeError("model down")

    assert decompose.decompose("q", boom) == []
