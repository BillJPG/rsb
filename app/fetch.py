import logging
import urllib.robotparser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import httpx
import trafilatura

from . import fixtures
from .config import settings

log = logging.getLogger("rsb.fetch")

# per-process robots.txt verdict cache: host -> RobotFileParser | None
# (None = robots unreachable)
_ROBOTS: dict[str, urllib.robotparser.RobotFileParser | None] = {}


def _robots_allowed(url: str) -> bool:
    """Check robots.txt for our UA, one fetch per host per process.
    Unreachable robots -> allow.
    """
    host = urlparse(url).netloc
    if host not in _ROBOTS:
        rp = urllib.robotparser.RobotFileParser()
        try:
            r = httpx.get(
                f"https://{host}/robots.txt",
                headers={"User-Agent": settings.fetch_user_agent},
                timeout=3.0,
                follow_redirects=True,
            )
            rp.parse(r.text.splitlines() if r.status_code == 200 else [])
        except Exception:  # noqa: BLE001 — unreachable robots is not a block signal
            rp = None
        _ROBOTS[host] = rp
    rp = _ROBOTS[host]
    return True if rp is None else rp.can_fetch(settings.fetch_user_agent, url)


def _cache_get(conn, url: str) -> str | None:
    if conn is None:
        return None
    row = conn.execute(
        "SELECT text, ts FROM page_cache WHERE url=?", (url,)
    ).fetchone()
    if not row:
        return None
    ts = datetime.fromisoformat(row["ts"])
    if datetime.now(timezone.utc) - ts > timedelta(
        days=settings.page_cache_ttl_days
    ):
        return None  # stale rows are misses (openalex_cache convention)
    return row["text"]


def _cache_put(conn, url: str, text: str) -> None:
    if conn is None:
        return
    conn.execute(
        "INSERT INTO page_cache(url,text,ts) VALUES(?,?,?) "
        "ON CONFLICT(url) DO UPDATE SET text=excluded.text, ts=excluded.ts",
        (url, text, datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()


def fetch_page(url: str, conn=None) -> str | None:
    """Fetch one URL -> clean main text. None on robots-block/failure/empty.
    Never raises.

    Layering mirrors openalex.search: page_cache TTL -> fixtures chokepoint
    -> network.
    """
    if not url or not url.startswith("http"):
        return None
    cached = _cache_get(conn, url)
    if cached is not None:
        return cached
    try:
        if settings.fixture_mode != "replay" and not _robots_allowed(url):
            log.info("fetch_page: robots disallow %s", url)
            return None

        def do_fetch():
            r = httpx.get(
                url,
                headers={"User-Agent": settings.fetch_user_agent},
                timeout=settings.fetch_timeout,
                follow_redirects=True,
            )
            r.raise_for_status()
            return {"text": trafilatura.extract(r.text) or ""}

        got = fixtures.fetch(conn, "page", {"url": url}, do_fetch)
        text = (got or {}).get("text") or ""
        if not text.strip():
            return None
        _cache_put(conn, url, text)
        return text
    except Exception as e:  # noqa: BLE001 — a dead page degrades to None
        log.warning("fetch_page: %s failed: %s", url, e)
        return None


def spans(text: str | None, max_words: int = 250,
          min_words: int = 40) -> list[str]:
    """Chunk clean text into self-contained spans.

    Paragraph-accumulating: paragraphs merge until max_words; an oversize
    paragraph hard-splits. Short trailing spans are allowed: merging one back
    into a flushed predecessor provably always exceeds max_words, and a tiny
    tail is harmless downstream. min_words is kept in the signature for
    interface stability but is currently unused.
    """
    if not text:
        return []
    out: list[str] = []
    cur: list[str] = []  # words accumulated for the current span
    for para in (p.strip() for p in text.split("\n\n")):
        if not para:
            continue
        words = para.split()
        while len(words) > max_words:  # giant paragraph: flush current span, then hard-split
            if cur:
                out.append(" ".join(cur))
                cur = []
            out.append(" ".join(words[:max_words]))
            words = words[max_words:]
        if len(cur) + len(words) > max_words:
            out.append(" ".join(cur))
            cur = []
        cur.extend(words)
    if cur:
        out.append(" ".join(cur))
    return out


def enrich(query: str, cands: list[dict], *, embed, conn=None,
           k: int | None = None) -> list[dict]:
    """Replace the first k candidates' snippets with their best query-matching
    page span.

    Parallel fetch (ThreadPoolExecutor), ONE batched embed call (query + every
    span), cosine best-span per candidate. Degrade-open at every layer: fetch
    miss / embed failure / no spans leaves the original snippet untouched.
    Returns copies; never mutates caller dicts.
    """
    from .rerank import cosine  # noqa: E402 — lazy: keep import graph flat

    k = k or settings.fetch_k
    out = [dict(c) for c in (cands or [])]
    targets = [(i, c["url"]) for i, c in enumerate(out[:k]) if c.get("url")]
    if not targets:
        return out

    # Deliberate: workers share the caller's single sqlite conn. CPython sqlite3 is serialized
    # (per-connection mutex), page_cache upserts are idempotent by URL, and one shared conn avoids
    # the multi-conn `database is locked` contention this codebase has been bitten by before.
    with ThreadPoolExecutor(max_workers=min(len(targets), 5)) as ex:
        texts = list(ex.map(lambda t: fetch_page(t[1], conn=conn), targets))

    per_cand: list[tuple[int, list[str]]] = []  # (candidate index, its spans)
    all_spans: list[str] = []
    for (i, _url), text in zip(targets, texts):
        ss = spans(text)[:40]  # ponytail: per-page span cap; tune if long-page selection suffers
        if ss:
            per_cand.append((i, ss))
            all_spans.extend(ss)
    if not all_spans:
        return out

    try:
        vectors = embed([query] + all_spans)
        if len(vectors) != len(all_spans) + 1:
            raise ValueError(
                f"embed returned {len(vectors)} for {len(all_spans) + 1} inputs"
            )
    except Exception as e:  # noqa: BLE001 — embed down = no enrichment
        log.warning("enrich: embed failed, keeping original snippets: %s", e)
        return out

    qv, svs = vectors[0], vectors[1:]
    pos = 0
    for i, ss in per_cand:
        scores = [cosine(qv, svs[pos + j]) for j in range(len(ss))]
        pos += len(ss)
        best = ss[max(range(len(ss)), key=lambda j: scores[j])]
        out[i]["snippet"] = best[:800]
        out[i]["enriched"] = True
    return out
