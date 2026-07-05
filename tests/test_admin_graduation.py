from fastapi.testclient import TestClient

from app import graduation, main


def test_admin_graduation_endpoint(monkeypatch):
    monkeypatch.setattr(graduation, "graduated",
                        lambda conn, user_id="local", **k: {"graduated": False, "user": user_id})
    client = TestClient(main.app)
    resp = client.get("/admin/graduation?user_id=bob")
    assert resp.status_code == 200
    assert resp.json()["graduated"] is False and resp.json()["user"] == "bob"
