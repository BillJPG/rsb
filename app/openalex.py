import hashlib
import json
from datetime import datetime, timedelta, timezone

import httpx

from . import fixtures
from .config import settings


def _norm_id(u: str) -> str:
    return (u or "").rstrip("/").split("/")[-1]


def _abstract(inv: dict | None) -> str:
    if not inv:
        return ""
    positions: list[tuple[int, str]] = []
    for word, idxs in inv.items():
        for i in idxs:
            positions.append((i, word))
    return " ".join(w for _, w in sorted(positions))


def _domain(raw: dict) -> str | None:
    pt = raw.get("primary_topic") or {}
    for key in ("field", "domain", "subfield"):
        d = (pt.get(key) or {}).get("display_name")
        if d:
            return d
    cs = raw.get("concepts") or []
    return cs[0].get("display_name") if cs else None


def _cache_key(query: str) -> str:
    """Normalize query to cache key: lowercase + collapse whitespace, then hash."""
    normalized = " ".join(query.lower().split())
    return hashlib.sha1(normalized.encode()).hexdigest()


def _parse(raw: dict) -> dict:
    return {
        "id": _norm_id(raw.get("id", "")),
        "title": raw.get("display_name") or "",
        "year": raw.get("publication_year"),
        "doi": raw.get("doi"),
        "domain": _domain(raw),
        "abstract": _abstract(raw.get("abstract_inverted_index")),
        "authors": [
            {"name": (a.get("author") or {}).get("display_name", "")}
            for a in (raw.get("authorships") or [])
        ],
    }


def _cache_get(conn, query: str):
    if conn is None:
        return None
    key = _cache_key(query)
    row = conn.execute(
        "SELECT response_json, ts FROM openalex_cache WHERE query=?", (key,)
    ).fetchone()
    if not row:
        return None
    # Check if row is older than TTL
    ts = datetime.fromisoformat(row["ts"])
    now = datetime.now(timezone.utc)
    if now - ts > timedelta(days=settings.cache_ttl_days):
        return None  # Treat stale rows as misses
    return json.loads(row["response_json"])


def _cache_put(conn, query: str, results: list[dict]) -> None:
    if conn is None:
        return
    key = _cache_key(query)
    conn.execute(
        "INSERT INTO openalex_cache(query,response_json,ts) VALUES(?,?,?) "
        "ON CONFLICT(query) DO UPDATE SET response_json=excluded.response_json, ts=excluded.ts",
        (key, json.dumps(results), datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()


def search(query: str, k: int, conn=None) -> list[dict]:
    """Grounded retrieval: OpenAlex works with a work_id + domain, cached per query for the stage."""
    # OpenAlex 400s on '?' (search-syntax char) — live smoke 2026-07-04; Lane-C queries are exactly "why ...?"
    query = query.replace("?", " ").strip()

    def do_fetch():
        if not settings.openalex_api_key:
            raise RuntimeError("OPENALEX_API_KEY missing")
        params = {"search": query, "per-page": k, "api_key": settings.openalex_api_key}
        if settings.openalex_mailto:
            params["mailto"] = settings.openalex_mailto
        r = httpx.get(
            settings.openalex_base + "/works", params=params, timeout=settings.openalex_timeout
        )
        r.raise_for_status()
        return r.json().get("results", [])

    raw_results = _cache_get(conn, query)
    if raw_results is None:
        raw_results = fixtures.fetch(conn, "openalex", {"search": query, "per_page": k}, do_fetch)
        _cache_put(conn, query, raw_results)

    out = []
    for raw in raw_results[:k]:
        p = _parse(raw)
        out.append(
            {
                "source": "openalex",
                "work_id": p["id"],
                "title": p["title"],
                "snippet": (p["abstract"] or p["title"])[:600],
                "url": p["doi"] or f"https://openalex.org/{p['id']}",
                "domain": p["domain"] or "science",
                "year": p["year"],
                "authors": p["authors"],
            }
        )
    return out
