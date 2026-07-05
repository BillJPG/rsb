import json
import re

import httpx

from .config import PROVIDERS, settings

# Single LLM chokepoint. Every model call in RSB goes through chat() or complete(); nodes never POST directly.


def chat(
    messages: list[dict],
    *,
    provider: str | None = None,
    model: str | None = None,
    temperature: float | None = None,
    timeout: float | None = None,
) -> dict:
    """Call the LLM and return text + usage tokens. Returns {"text": str, "tokens_in": int|None, "tokens_out": int|None}.

    - Ollama native: extracts tokens from prompt_eval_count / eval_count
    - OpenAI-compat: extracts tokens from usage.prompt_tokens / usage.completion_tokens
    - Missing counts return None (never fabricated).
    """
    provider = provider or settings.default_provider
    p = PROVIDERS.get(provider) or PROVIDERS[settings.default_provider]
    model = model or (p["models"][0] if p["models"] else settings.default_model)

    tmo = timeout or settings.llm_timeout

    # Ollama native path: /api/chat honors think:false, so reasoning models stay fast and return clean
    # content (no 3000-token reasoning dump the /v1 compat shim would emit).
    if p.get("kind") == "ollama_native":
        base = p["base_url"].rstrip("/")
        if base.endswith("/v1"):
            base = base[: -len("/v1")].rstrip("/")
        # num_predict: hard generation cap — bounds pathological decode loops (see config)
        options: dict = {"num_ctx": 8192, "num_predict": settings.llm_num_predict}
        if temperature is not None:
            options["temperature"] = temperature
        body: dict = {"model": model, "messages": messages, "think": False, "stream": False, "options": options}
        r = httpx.post(f"{base}/api/chat", json=body, timeout=tmo)
        r.raise_for_status()
        resp = r.json()
        return {
            "text": (resp.get("message", {}).get("content") or "").strip(),
            "tokens_in": resp.get("prompt_eval_count"),
            "tokens_out": resp.get("eval_count"),
        }

    # OpenAI-compatible path for cloud providers (anthropic/openai/google shims).
    headers = {}
    key = p.get("key") or ""
    if key:
        headers["Authorization"] = f"Bearer {key}"
    body = {"model": model, "messages": messages, "stream": False}
    if temperature is not None:
        body["temperature"] = temperature
    r = httpx.post(
        p["base_url"].rstrip("/") + "/chat/completions", json=body, headers=headers, timeout=tmo
    )
    r.raise_for_status()
    resp = r.json()
    usage = resp.get("usage") or {}
    return {
        "text": (resp["choices"][0]["message"].get("content") or "").strip(),
        "tokens_in": usage.get("prompt_tokens"),
        "tokens_out": usage.get("completion_tokens"),
    }


def complete(
    messages: list[dict],
    *,
    provider: str | None = None,
    model: str | None = None,
    temperature: float | None = None,
    timeout: float | None = None,
) -> str:
    """Wrapper around chat() for backward compatibility. Returns just the text."""
    return chat(messages, provider=provider, model=model, temperature=temperature, timeout=timeout)["text"]


def stream_chat(
    messages: list[dict],
    *,
    provider: str | None = None,
    model: str | None = None,
    temperature: float | None = None,
    timeout: float | None = None,
    usage_out: dict | None = None,
):
    """Yield text chunks from the ollama-native streaming endpoint; fill usage_out at the end.

    ponytail: ollama-only — the demo streams via the local model; hosted streaming lands with a
    hosted key (OPEN_QUESTIONS). Loud NotImplementedError, never a silent non-stream fallback.
    """
    provider = provider or settings.default_provider
    p = PROVIDERS.get(provider) or PROVIDERS[settings.default_provider]
    if p.get("kind") != "ollama_native":
        raise NotImplementedError("stream_chat: ollama only this phase")
    model = model or (p["models"][0] if p["models"] else settings.default_model)
    base = p["base_url"].rstrip("/")
    if base.endswith("/v1"):
        base = base[: -len("/v1")].rstrip("/")
    options: dict = {"num_ctx": 8192, "num_predict": settings.llm_num_predict}
    if temperature is not None:
        options["temperature"] = temperature
    body = {"model": model, "messages": messages, "think": False, "stream": True, "options": options}
    with httpx.stream("POST", f"{base}/api/chat", json=body,
                      timeout=timeout or settings.llm_timeout) as r:
        r.raise_for_status()
        for line in r.iter_lines():
            if not line:
                continue
            d = json.loads(line)
            chunk = (d.get("message") or {}).get("content") or ""
            if chunk:
                yield chunk
            if d.get("done") and usage_out is not None:
                usage_out["tokens_in"] = d.get("prompt_eval_count")
                usage_out["tokens_out"] = d.get("eval_count")


def extract_json(text: str) -> dict:
    """Parse the first JSON object out of an LLM reply, tolerating fences, chatter, and truncation.

    Local reasoning models often drop the final closing brace (or get cut mid-string). We scan from
    the first '{', balancing braces/brackets outside of strings, and repair by appending the closers
    that are still open. Raises on genuine garbage — callers fall back so a flaky reply never 500s.
    """
    t = (text or "").strip()
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z]*\n?", "", t)
        t = re.sub(r"\n?```$", "", t).strip()
    a = t.find("{")
    if a < 0:
        raise ValueError("no JSON object found")
    t = t[a:]

    stack: list[str] = []
    in_str = esc = False
    end: int | None = None
    for i, ch in enumerate(t):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append(ch)
        elif ch in "}]":
            if stack:
                stack.pop()
            if not stack:
                end = i + 1
                break
    if end is not None:
        return json.loads(t[:end])
    # truncated: close a dangling string, then every still-open [ or { in reverse.
    repair = ('"' if in_str else "") + "".join("}" if c == "{" else "]" for c in reversed(stack))
    return json.loads(t + repair)


def embed(
    texts: list[str],
    *,
    provider: str = "ollama",
    model: str | None = None,
    timeout: float = 30.0,
) -> list[list[float]]:
    """Embed texts via the OpenAI-compatible /embeddings endpoint (Ollama serves it locally).

    Returns one vector per input, input order preserved. Raises on transport/HTTP error — the
    reranker's caller degrades to pre-rerank order (zero-silent-failure), never a silent
    zero-vector.
    """
    p = PROVIDERS.get(provider) or PROVIDERS[settings.default_provider]
    model = model or settings.embed_model
    headers = {}
    key = p.get("key") or ""
    if key and provider != "ollama":
        headers["Authorization"] = f"Bearer {key}"
    r = httpx.post(
        p["base_url"].rstrip("/") + "/embeddings",
        json={"model": model, "input": list(texts)},
        headers=headers,
        timeout=timeout,
    )
    r.raise_for_status()
    data = r.json().get("data") or []
    return [d["embedding"] for d in data]
