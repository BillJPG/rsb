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
        out.extend(openalex.search(query, k, conn=conn))
    except Exception as e:  # noqa: BLE001 — demo resilience; a dead source just yields no grounded works
        log.warning("blend: openalex failed: %s", e)
    try:
        out.extend(tavily.search(query, max(3, k // 2), conn=conn))
    except Exception as e:  # noqa: BLE001
        log.warning("blend: tavily failed: %s", e)
    return out
