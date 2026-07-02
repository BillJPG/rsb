"""B12 ACs: replay never touches the network; a missing fixture fails loudly, never falls through."""
import pytest

from app import db, fixtures
from app.config import settings


@pytest.fixture()
def conn():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def _no_network():
    raise AssertionError("network was hit in replay mode")


def test_off_mode_passes_through(conn, monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "off")
    assert fixtures.fetch(conn, "openalex", {"q": "x"}, lambda: [{"id": "W1"}]) == [{"id": "W1"}]
    assert conn.execute("SELECT COUNT(*) n FROM fixture").fetchone()["n"] == 0


def test_record_persists_then_replay_serves_without_network(conn, monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "record")
    out = fixtures.fetch(conn, "openalex", {"q": "x"}, lambda: [{"id": "W1"}])
    assert out == [{"id": "W1"}]
    assert conn.execute("SELECT COUNT(*) n FROM fixture").fetchone()["n"] == 1

    monkeypatch.setattr(settings, "fixture_mode", "replay")
    assert fixtures.fetch(conn, "openalex", {"q": "x"}, _no_network) == [{"id": "W1"}]


def test_replay_missing_fixture_fails_loudly(conn, monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "replay")
    with pytest.raises(fixtures.FixtureMissing) as e:
        fixtures.fetch(conn, "tavily", {"q": "never-recorded"}, _no_network)
    assert "tavily" in str(e.value) and "never-recorded" in str(e.value)


def test_key_distinguishes_service_and_request(conn, monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "record")
    fixtures.fetch(conn, "openalex", {"q": "x"}, lambda: ["A"])
    fixtures.fetch(conn, "tavily", {"q": "x"}, lambda: ["B"])   # same request, other service
    monkeypatch.setattr(settings, "fixture_mode", "replay")
    assert fixtures.fetch(conn, "openalex", {"q": "x"}, _no_network) == ["A"]
    assert fixtures.fetch(conn, "tavily", {"q": "x"}, _no_network) == ["B"]


def test_openalex_and_tavily_replay_end_to_end(conn, monkeypatch):
    """The real clients serve parsed results from fixtures with networking disabled."""
    import httpx

    from app import openalex, tavily

    def boom(*a, **kw):
        raise AssertionError("httpx called in replay mode")

    monkeypatch.setattr(httpx, "get", boom)
    monkeypatch.setattr(httpx, "post", boom)
    monkeypatch.setattr(settings, "fixture_mode", "replay")

    # seed fixtures the way `record` would store them (raw API shapes)
    monkeypatch.setattr(settings, "fixture_mode", "record")
    monkeypatch.setattr(settings, "openalex_api_key", "k")
    monkeypatch.setattr(settings, "tavily_api_key", "k")
    fixtures.fetch(conn, "openalex", {"search": "kelly", "per_page": 8},
                   lambda: [{"id": "https://openalex.org/W1", "display_name": "Kelly criterion",
                             "publication_year": 1956, "doi": None,
                             "primary_topic": {"field": {"display_name": "Economics"}},
                             "abstract_inverted_index": {"bet": [0], "sizing": [1]},
                             "authorships": []}])
    fixtures.fetch(conn, "tavily", {"query": "kelly", "k": 4},
                   lambda: [{"title": "blog", "content": "text", "url": "https://b"}])
    monkeypatch.setattr(settings, "fixture_mode", "replay")

    works = openalex.search("kelly", 8, conn=conn)
    assert works[0]["work_id"] == "W1" and works[0]["domain"] == "Economics"
    webs = tavily.search("kelly", 4, conn=conn)
    assert webs[0]["source"] == "web" and webs[0]["title"] == "blog"


def test_replay_without_conn_fails_loudly(monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "replay")
    with pytest.raises(fixtures.FixtureMissing):
        fixtures.fetch(None, "openalex", {"q": "x"}, _no_network)


def test_unknown_mode_fails_loudly(conn, monkeypatch):
    monkeypatch.setattr(settings, "fixture_mode", "Replay")  # typo'd casing must not silently record
    with pytest.raises(fixtures.FixtureMissing):
        fixtures.fetch(conn, "openalex", {"q": "x"}, _no_network)


def test_settings_rejects_bad_fixture_mode(monkeypatch):
    import pydantic

    from app.config import Settings

    monkeypatch.setenv("RSB_FIXTURE_MODE", "bogus")
    with pytest.raises(pydantic.ValidationError):
        Settings()
