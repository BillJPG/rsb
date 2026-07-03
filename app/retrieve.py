import logging

from . import openalex, tavily
from .config import settings

log = logging.getLogger("rsb.retrieve")


def blend(query: str, k: int | None = None, conn=None) -> list[dict]:
    """Merge OpenAlex (grounded) + Tavily (web) into ONE candidate set. No lane-based routing.

    Resilient by design: if a source errors (missing key, rate-limit, timeout) the turn still
    proceeds on whatever the other returned — a demo must not die because one API blipped.
    Every item carries `source`; OpenAlex items carry `work_id`.
    """
    k = k or settings.retrieve_k
    out: list[dict] = []
    try:
        for c in openalex.search(query, k, conn=conn):
            c["conditioning"] = "base"
            out.append(c)
    except Exception as e:  # noqa: BLE001 — demo resilience; a dead source just yields no grounded works
        log.warning("blend: openalex failed: %s", e)
    try:
        for c in tavily.search(query, max(3, k // 2), conn=conn):
            c["conditioning"] = "base"
            out.append(c)
    except Exception as e:  # noqa: BLE001
        log.warning("blend: tavily failed: %s", e)
    return out


def frame_candidates(reframed: list[dict], k: int | None = None, conn=None) -> list[dict]:
    """Frame-conditioned retrieval (B4): one OpenAlex search per reframed far/near-domain query."""
    k = k or settings.retrieve_k
    out: list[dict] = []
    for rf in reframed:
        try:
            for c in openalex.search(rf["query"], max(3, k // 2), conn=conn):
                c["conditioning"] = "frame"
                c["frame_domain"] = rf["domain"]
                out.append(c)
        except Exception as e:  # noqa: BLE001 — blend convention: log + proceed on partial retrieval
            log.warning("frame_candidates: %s failed: %s", rf.get("domain"), e)
    return out
