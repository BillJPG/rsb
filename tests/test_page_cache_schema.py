from app import db
from app.config import settings


def test_page_cache_table_exists():
    c = db.connect(":memory:")
    db.init_db(c)
    cols = {r["name"] for r in c.execute("PRAGMA table_info(page_cache)")}
    assert {"url", "user_id", "text", "ts"} <= cols
    c.close()


def test_fetch_settings_present():
    assert settings.fetch_enabled is True
    assert settings.fetch_k == 5
    assert settings.fetch_timeout == 5.0
    assert settings.page_cache_ttl_days == 7
    assert "RSB" in settings.fetch_user_agent
