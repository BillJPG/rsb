import logging
import urllib.robotparser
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
        if not _robots_allowed(url):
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
    paragraph hard-splits; a trailing span shorter than min_words merges
    back into its predecessor.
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
    if len(out) >= 2 and len(out[-1].split()) < min_words:
        if len(out[-2].split()) + len(out[-1].split()) <= max_words:
            tail = out.pop()
            out[-1] = out[-1] + " " + tail
    return out
