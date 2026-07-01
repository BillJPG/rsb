def short_cite(cand: dict) -> str:
    """Compact chip label for a grounded source, e.g. 'Kelly (1956)'.

    Falls back to a truncated title when authorship is missing so the chip is never blank.
    """
    authors = cand.get("authors") or []
    name = ""
    if authors:
        a0 = authors[0]
        name = a0.get("name", "") if isinstance(a0, dict) else str(a0)
    last = name.split()[-1] if name else ""
    year = cand.get("year") or "n.d."
    if last:
        return f"{last} ({year})"
    return str(cand.get("title") or "source")[:30]
