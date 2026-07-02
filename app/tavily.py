import httpx

from . import fixtures
from .config import settings

# Web retrieval — secondary/supplementary, NOT the academic spine. Tagged source='web' so synthesis
# marks these ungroundable (no work_id).


def search(query: str, k: int = 5, conn=None) -> list[dict]:
    def do_fetch():
        if not settings.tavily_api_key:
            raise RuntimeError("TAVILY_API_KEY missing")
        r = httpx.post(
            "https://api.tavily.com/search",
            json={"api_key": settings.tavily_api_key, "query": query,
                  "topic": "general", "max_results": k},
            timeout=settings.tavily_timeout,
        )
        r.raise_for_status()
        return r.json().get("results", [])

    items = fixtures.fetch(conn, "tavily", {"query": query, "k": k}, do_fetch)
    out = []
    for it in items:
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
