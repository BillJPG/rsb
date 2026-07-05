import app.llm as llm


def test_embed_posts_and_unwraps(monkeypatch):
    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"data": [{"embedding": [0.1, 0.2]}, {"embedding": [0.3, 0.4]}]}

    def _post(url, json=None, headers=None, timeout=None):
        captured["url"], captured["input"] = url, json["input"]
        return _Resp()

    monkeypatch.setattr(llm.httpx, "post", _post)
    out = llm.embed(["a", "b"], provider="ollama")
    assert out == [[0.1, 0.2], [0.3, 0.4]]
    assert captured["url"].endswith("/embeddings")
    assert captured["input"] == ["a", "b"]
