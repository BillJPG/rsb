"""llm v2: usage reporting + streaming; tokens recorded in trace spans, never fabricated."""
import json

import httpx
import pytest

from app import db, llm, trace


class _Resp:
    def __init__(self, payload, lines=None):
        self._payload, self._lines = payload, lines
        self.status_code = 200

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload

    def iter_lines(self):
        yield from self._lines


def test_chat_returns_usage_from_ollama_native(monkeypatch):
    def fake_post(url, **kw):
        assert url.endswith("/api/chat")
        return _Resp({"message": {"content": "hi"}, "prompt_eval_count": 12, "eval_count": 5})

    monkeypatch.setattr(httpx, "post", fake_post)
    out = llm.chat([{"role": "user", "content": "q"}], provider="ollama", model="m")
    assert out == {"text": "hi", "tokens_in": 12, "tokens_out": 5}


def test_chat_missing_usage_is_none_not_fabricated(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda url, **kw: _Resp({"message": {"content": "hi"}}))
    out = llm.chat([{"role": "user", "content": "q"}], provider="ollama", model="m")
    assert out["tokens_in"] is None and out["tokens_out"] is None


def test_complete_still_returns_text(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda url, **kw: _Resp({"message": {"content": "plain"}}))
    assert llm.complete([{"role": "user", "content": "q"}], provider="ollama", model="m") == "plain"


def test_stream_chat_yields_chunks_and_fills_usage(monkeypatch):
    lines = [
        json.dumps({"message": {"content": "Hel"}, "done": False}),
        json.dumps({"message": {"content": "lo"}, "done": False}),
        json.dumps({"message": {"content": ""}, "done": True,
                    "prompt_eval_count": 7, "eval_count": 2}),
    ]

    class _Stream:
        def __enter__(self):
            return _Resp({}, lines=lines)

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: _Stream())
    usage = {}
    chunks = list(llm.stream_chat([{"role": "user", "content": "q"}],
                                  provider="ollama", model="m", usage_out=usage))
    assert "".join(chunks) == "Hello"
    assert usage == {"tokens_in": 7, "tokens_out": 2}


def test_stream_chat_non_ollama_is_loud():
    with pytest.raises(NotImplementedError):
        list(llm.stream_chat([{"role": "user", "content": "q"}], provider="openai", model="gpt-5"))


def test_span_records_tokens_when_caller_sets_them():
    c = db.connect(":memory:")
    db.init_db(c)
    tid = trace.new_trace_id()
    with trace.span(c, tid, "synthesize") as box:
        box["output"] = {"ok": 1}
        box["tokens_in"], box["tokens_out"] = 100, 20
    (s,) = trace.get_trace(c, tid)
    assert s["tokens_in"] == 100 and s["tokens_out"] == 20
