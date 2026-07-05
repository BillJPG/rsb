from app import db, fetch


class _Resp:
    status_code = 200
    text = "<html><body><p>real content</p></body></html>"

    def raise_for_status(self):
        pass


def _allow_robots(monkeypatch):
    monkeypatch.setattr(fetch, "_robots_allowed", lambda url: True)


def test_fetch_page_extracts_and_caches(monkeypatch):
    _allow_robots(monkeypatch)
    calls = {"n": 0}

    def fake_get(url, headers=None, timeout=None, follow_redirects=None):
        calls["n"] += 1
        return _Resp()

    monkeypatch.setattr(fetch.httpx, "get", fake_get)
    monkeypatch.setattr(fetch.trafilatura, "extract", lambda html: "real content")
    c = db.connect(":memory:")
    db.init_db(c)
    assert fetch.fetch_page("https://x.com/a", conn=c) == "real content"
    # second call served from page_cache — no new network hit
    assert fetch.fetch_page("https://x.com/a", conn=c) == "real content"
    assert calls["n"] == 1
    c.close()


def test_fetch_page_degrades_to_none(monkeypatch):
    _allow_robots(monkeypatch)

    def boom(url, headers=None, timeout=None, follow_redirects=None):
        raise RuntimeError("net down")

    monkeypatch.setattr(fetch.httpx, "get", boom)
    assert fetch.fetch_page("https://x.com/a", conn=None) is None


def test_fetch_page_respects_robots(monkeypatch):
    monkeypatch.setattr(fetch, "_robots_allowed", lambda url: False)
    called = {"n": 0}

    def fake_get(url, headers=None, timeout=None, follow_redirects=None):
        called["n"] += 1
        return _Resp()

    monkeypatch.setattr(fetch.httpx, "get", fake_get)
    assert fetch.fetch_page("https://x.com/a", conn=None) is None
    assert called["n"] == 0


def test_fetch_page_replay_skips_robots(monkeypatch):
    from app.config import settings as _settings
    monkeypatch.setattr(_settings, "fixture_mode", "replay")
    robots_called = {"n": 0}

    def spy_robots(url):
        robots_called["n"] += 1
        return False

    monkeypatch.setattr(fetch, "_robots_allowed", spy_robots)
    # replay with no fixture recorded -> FixtureMissing inside try -> degrades to None,
    # but robots must never have been consulted
    assert fetch.fetch_page("https://x.com/a", conn=None) is None
    assert robots_called["n"] == 0
