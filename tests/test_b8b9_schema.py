from app import db
from app.config import settings


def test_bridge_surfaced_table():
    c = db.connect(":memory:")
    db.init_db(c)
    cols = {r["name"] for r in c.execute("PRAGMA table_info(bridge_surfaced)")}
    assert {"id", "user_id", "pair_hash", "surfaced_at", "dismissed", "session_id"} <= cols
    c.close()


def test_b8b9_settings():
    assert settings.grad_min_nodes == 30
    assert settings.grad_min_schema_tags == 5
    assert settings.grad_min_surprise_useful == 0.5
    assert settings.push_session_cap == 3
    assert settings.push_cooldown_days == 30
    assert settings.push_enabled is False
