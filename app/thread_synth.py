import json
import re

from . import synth, validator

# Cross-turn synthesis (spec §5): fold every persisted grounded answer in a thread into ONE grounded
# answer. Reuses stored answers only — no retrieval, no extraction, no bridge. Not persisted (v1).

_SYNTH_INSTRUCTION = (
    "Synthesize the source material below into ONE coherent grounded answer in plain prose. "
    "Cite ONLY the numbered sources inline as [n]. Make NO claims beyond the sources. No analogies."
)


def _load_segments(conn, thread_id):
    rows = conn.execute(
        "SELECT grounded_json FROM message WHERE thread_id=? AND role='assistant' "
        "ORDER BY created_at, rowid",
        (thread_id,),
    ).fetchall()
    turns = []
    for r in rows:
        try:
            obj = json.loads(r["grounded_json"]) if r["grounded_json"] else None
        except Exception:  # noqa: BLE001 — skip a garbled row, never crash the synthesis
            continue
        if isinstance(obj, dict) and obj.get("segments"):
            turns.append({"segments": obj["segments"], "citations": obj.get("citations") or []})
    return turns


def synthesize_thread(conn, thread_id, complete, *, mode="joe", user_id="local") -> dict:
    turns = _load_segments(conn, thread_id)

    # union citations, dedup by work_id, renumber 1..k
    union: list[dict] = []
    new_n_by_wid: dict[str, int] = {}
    for t in turns:
        for c in t["citations"]:
            wid = c.get("work_id")
            if wid and wid not in new_n_by_wid:
                n = len(union) + 1
                new_n_by_wid[wid] = n
                union.append({"n": n, "work_id": wid, "doi": c.get("doi"), "title": c.get("title")})

    if not union:
        return {"thread_id": thread_id, "mode": mode, "kind": "synthesis",
                "grounded": [], "citations": []}

    # per-turn old-n -> work_id -> new-n, so stored [n] markers don't collide across turns
    source_lines = []
    for t in turns:
        old_to_wid = {c["n"]: c.get("work_id") for c in t["citations"] if c.get("n") is not None}
        for seg in t["segments"]:
            text = _remap_markers(seg.get("text", ""), old_to_wid, new_n_by_wid)
            if text:
                source_lines.append(text)

    # numbered sources block the model can cite by [new_n]
    src_block = "\n".join(f"[{u['n']}] {u.get('title') or u['work_id']}" for u in union)
    content = (
        f"SOURCE MATERIAL:\n" + "\n".join(source_lines) + "\n\n"
        f"NUMBERED SOURCES:\n{src_block}\n\n{_SYNTH_INSTRUCTION}"
    )
    prose = complete([{"role": "user", "content": content}], temperature=0.3)

    parsed = synth.parse_grounded(prose, union)
    cleaned = validator.clean(parsed, conn=conn, user_id=user_id)
    return {"thread_id": thread_id, "mode": mode, "kind": "synthesis",
            "grounded": cleaned["grounded"], "citations": cleaned["citations"]}


def _remap_markers(text: str, old_to_wid: dict, new_n_by_wid: dict) -> str:
    """Rewrite [old_n] -> [new_n] via work_id; drop a marker whose work isn't in the union."""
    def repl(m):
        old = int(m.group(1))
        wid = old_to_wid.get(old)
        new = new_n_by_wid.get(wid) if wid else None
        return f"[{new}]" if new else ""
    return re.sub(r"\[(\d+)\]", repl, text).replace("  ", " ").strip()
