import httpx

from .config import settings

# Web retrieval — secondary/supplementary, NOT the academic spine. Tagged source='web' so synthesis
# marks these ungroundable (no work_id).


def search(query: str, k: int = 5) -> list[dict]:
    if not settings.tavily_api_key:
        raise RuntimeError("TAVILY_API_KEY missing")
    r = httpx.post(
        "https://api.tavily.com/search",
        json={
            "api_key": settings.tavily_api_key,
            "query": query,
            "topic": "general",
            "max_results": k,
        },
        timeout=settings.tavily_timeout,
    )
    r.raise_for_status()
    out = []
    for it in r.json().get("results", []):
        out.append(
            {
                "source": "web",
                "work_id": None,
                "title": it.get("title", ""),
                "snippet": (it.get("content") or "")[:600],
                "url": it.get("url"),
                "domain": "web",
                "year": None,
                "authors": [],
            }
        )
    return out
