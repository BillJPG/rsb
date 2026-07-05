import re

from . import feedback, llm, validator

# Two-mode synthesis (v2, Task 6). NORTH STAR (brief §North Star): never present an unproven
# cross-domain analogy as fact. v2 splits synthesis into TWO passes — a grounded prose pass (below)
# and a separate bridge pass — so the analogy can never contaminate the grounded answer by
# construction. The legacy single-call `synthesize()` (grounded+ungrounded in one JSON blob) was
# retired when app/turn.py switched to the two-phase engine.

# Shared Joe fallback: the code-forced trailing question when the model didn't supply one (or
# supplied null). bridge_pass — and turn.py's no-bridge termination — reuse this exact text.
_JOE_FALLBACK_TQ = "Where else have you seen this same structure play out?"


# B5 pass 1 (Task 4): grounded prose with [n] citations, streamed token-by-token.
# Only OpenAlex candidates are numbered — [n] resolves to a retained OpenAlex work, so a web
# candidate that got a number would let the model "cite" an un-vetted source as if it were grounded.
# Exception: cite_web=True (Option C web focus mode) numbers web candidates — they are real
# URL-backed sources, cited inline like any other.

_GROUNDED_INSTRUCTION = (
    "Write a concise grounded answer in plain prose; cite ONLY the numbered sources inline as [n] "
    "immediately after the claim each supports; never cite the web-context block inline; "
    "no analogies here."
)


def number_candidates(candidates: list[dict], cite_web: bool = False) -> list[dict]:
    """Assign `n` 1..k in list order. Default: only OpenAlex works (work_id) are numbered — a web
    candidate with a number would let the model cite an un-vetted source as if it were grounded.
    cite_web=True: web candidates are real URL-backed sources and ARE numbered.
    """
    out = []
    n = 0
    for c in candidates or []:
        c2 = dict(c)
        if c2.get("work_id") or cite_web:
            n += 1
            c2["n"] = n
        else:
            c2["n"] = None
        out.append(c2)
    return out


_GROUNDED_INSTRUCTION_WEB = (
    "Write a concise grounded answer in plain prose; cite the numbered sources inline as [n] "
    "immediately after the claim each supports; every factual claim needs a [n]; no analogies here."
)


def build_grounded_messages(
    query: str, numbered: list[dict], cite_web: bool = False
) -> list[dict]:
    """Single user message: numbered sources block, then (academic mode) an unnumbered web block."""
    src_lines = [
        f"[{c['n']}] {c.get('title', '')} — {c.get('snippet', '')}"
        for c in numbered
        if c.get("n")
    ]
    web_lines = [
        f"{c.get('title', '')} — {c.get('snippet', '')}"
        for c in numbered
        if not c.get("n")
    ]
    sources_block = "\n".join(src_lines) if src_lines else "(no numbered sources)"
    if cite_web:
        content = (
            f"QUERY: {query}\n\n"
            f"NUMBERED SOURCES:\n{sources_block}\n\n"
            f"{_GROUNDED_INSTRUCTION_WEB}"
        )
    else:
        web_block = "\n".join(web_lines) if web_lines else "(no web context)"
        content = (
            f"QUERY: {query}\n\n"
            f"NUMBERED SOURCES:\n{sources_block}\n\n"
            f"WEB CONTEXT (background only — never cite inline):\n{web_block}\n\n"
            f"{_GROUNDED_INSTRUCTION}"
        )
    return [{"role": "user", "content": content}]


def parse_grounded(prose: str, numbered: list[dict]) -> dict:
    """Split prose into paragraph segments and collect [n] markers per segment.

    `citations` at the top level is the retained set: only numbered works ACTUALLY cited
    somewhere in the prose. A marker for a number that doesn't correspond to any numbered
    candidate (fabricated by the model) is left in the segment's own `citations` list for the
    validator to catch as an orphan — it is never added to the top-level retained set here.
    """
    by_n = {c["n"]: c for c in (numbered or []) if c.get("n")}
    segments = []
    cited_ns: set[int] = set()
    for seg in (prose or "").split("\n\n"):
        text = seg.strip()
        if not text:
            continue
        ns = [int(m) for m in re.findall(r"\[(\d+)\]", text)]
        segments.append({"text": text, "citations": ns})
        cited_ns.update(ns)

    retained = sorted(cited_ns & by_n.keys())
    citations = [
        {
            "n": n,
            "work_id": by_n[n].get("work_id"),
            "doi": by_n[n].get("doi"),
            "title": by_n[n].get("title"),
            "url": by_n[n].get("url"),
        }
        for n in retained
    ]
    return {"grounded": segments, "citations": citations}


# B5 pass 2 (Task 5): the bridge block — the cross-domain analogy claim itself, always ungrounded
# and always labeled as a hypothesis (never asserted as fact), plus map-back, terminations, and
# follow-ups. NORTH STAR again: a bridge that fails to parse must degrade to `None`, never get
# fabricated by a code-level fallback — that's the caller's `bridge_note` (Task 6) to render.

_GENERIC_FOLLOWUPS = [
    "What's a related question worth exploring next?",
    "What would surprise you if it turned out to be false here?",
    "Where else might this same structure show up?",
]

_BRIDGE_FMT = (
    'Return ONLY JSON: {"bridge_claim":"...","ungrounded":[{"text":"...","kind":"analogy|web"}],'
    '"trailing_question":"...|null","related_followups":["...","...","..."]}.\n'
    "The bridge is a HYPOTHESIS to explore, not an established fact — never assert it as fact. "
    "bridge_claim MUST include an explicit map-back naming what plays the role of what "
    "(\"X plays the role of Y in your terms\"). ungrounded may hold up to 2 EXTRA analogy/web "
    "items beyond the bridge claim itself. related_followups holds exactly 3 short prompts."
)


def _fmt_structure(extraction: dict) -> str:
    extraction = extraction or {}
    tag = extraction.get("schema_tag", "?")
    chain = " -> ".join(
        f"{(s or {}).get('relation', '?')}({','.join((s or {}).get('args') or [])})"
        for s in (extraction.get("skeleton") or [])
    )
    bindings = extraction.get("role_bindings") or {}
    bstr = ", ".join(f"{k}={v}" for k, v in bindings.items()) or "(none)"
    return f"schema_tag={tag}\nskeleton: {chain or '(none)'}\nrole_bindings: {bstr}"


def _fmt_frame_titles(frame_cands: list[dict]) -> str:
    titles = [c.get("title", "") for c in (frame_cands or [])[:3]]
    return "; ".join(t for t in titles if t) or "(none)"


def _bridge_messages(query: str, extraction: dict, far_domain: str, reframed_query: str,
                      frame_cands: list[dict]) -> list[dict]:
    content = (
        f"QUERY: {query}\n\n"
        f"STRUCTURE:\n{_fmt_structure(extraction)}\n\n"
        f"FAR-DOMAIN ({far_domain}) REFRAMED QUESTION: {reframed_query}\n\n"
        f"TOP FRAME CANDIDATES: {_fmt_frame_titles(frame_cands)}\n\n"
        f"{_BRIDGE_FMT}"
    )
    return [{"role": "user", "content": content}]


def _first_wid(cands: list[dict]):
    """First candidate carrying a real work_id (skips web candidates, which have none)."""
    for c in cands or []:
        wid = c.get("work_id")
        if wid:
            return wid
    return None


def _pad_to_three(items: list[str]) -> list[str]:
    items = [str(x).strip() for x in items if str(x or "").strip()]
    i = 0
    while len(items) < 3:
        items.append(_GENERIC_FOLLOWUPS[i % len(_GENERIC_FOLLOWUPS)])
        i += 1
    return items[:3]


def bridge_pass(query: str, mode: str, extraction: dict, far_domain: str, reframed_query: str,
                 base_cands: list[dict], frame_cands: list[dict], complete, systematicity_score,
                 conn=None, user_id: str = "local") -> dict:
    # `conn` feeds the internal validator cleans so citation-integrity violations in bridge output
    # (stray [n] markers, missing kinds) land on the audit trail — the text is cleaned either way.
    is_joe = mode == "joe"
    messages = _bridge_messages(query, extraction, far_domain, reframed_query, frame_cands)

    bridge = None
    ungrounded: list[dict] = []
    tq = None
    followups: list = []
    try:
        raw = complete(messages, temperature=0.4)
        d = llm.extract_json(raw)
        claim = str(d.get("bridge_claim") or "").strip()
        if not claim:  # no usable claim — treat like any other parse failure, stay honest
            raise ValueError("empty bridge_claim")

        wid_a = _first_wid(base_cands)
        wid_b = _first_wid(frame_cands)
        cleaned_claim = validator.clean_ungrounded(
            [{"text": claim, "kind": "analogy"}], conn=conn, user_id=user_id)[0]["text"]

        bridge = {
            "claim": cleaned_claim,
            "kind": "analogy",
            "far_domain": far_domain,
            "systematicity": systematicity_score,
            # B10 affordance: pair_hash is ALWAYS present (feedback invariant), falling back to the
            # query/reframed_query text when a real work_id endpoint isn't available.
            "pair_hash": feedback.pair_hash(wid_a or query, wid_b or reframed_query),
        }
        if wid_a and wid_b:  # grounded chips are optional; the claim's label+hash are not
            bridge["endpoints"] = [wid_a, wid_b]

        ungrounded = validator.clean_ungrounded(d.get("ungrounded") or [], conn=conn, user_id=user_id)
        tq = d.get("trailing_question")
        followups = list(d.get("related_followups") or [])
    except Exception:  # noqa: BLE001 — LLM/parse failure degrades to an honest None, never a fabrication
        bridge = None
        ungrounded = []
        tq = None
        followups = []

    followups = _pad_to_three(followups)

    # Code-level termination guarantee (same pattern as synthesize()): trusted to code, not the model.
    if is_joe:
        if not tq or str(tq).strip().lower() in ("", "null", "none"):
            tq = _JOE_FALLBACK_TQ
        # Joe's trailing question is the primary suggestion — force it to the front, deduped.
        followups = _pad_to_three([tq] + [f for f in followups if f != tq])
    else:
        tq = None  # the Oracle delivers the frame; it never ends on a question

    return {"ungrounded": ungrounded, "bridge": bridge, "trailing_question": tq,
            "related_followups": followups}
