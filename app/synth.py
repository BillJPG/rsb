import re

from . import citation, feedback, llm, validator

# Two-mode synthesis. NORTH STAR (brief §North Star): never present an unproven cross-domain analogy
# as fact. The grounded/ungrounded split is enforced HERE in code, not left to the prompt — a model
# that ignores the instruction still cannot land an analogy in `grounded` (see _clean_grounded), and
# the trailing-question termination is forced per mode below, not trusted to the model.

_SYS_CORE = (
    "You are RSB, a discovery research assistant that extends the user's thinking surface. "
    "Separate GROUNDED claims — each backed by an OpenAlex work_id from SOURCES — from UNGROUNDED "
    "claims (cross-domain analogies, or web-only facts). Never state an analogy as established fact. "
)

_SYS_ANALOGY_NUDGE = (
    "Always offer at least one cross-domain analogy in ungrounded — a structural rhyme from a DIFFERENT "
    "field than the query (e.g. ecology, physics, epidemiology). The analogy is the point of the tool, "
    "but it is a hypothesis to test, never a fact."
)

_NO_ANALOGY = (
    "LANE A — plain lookup: do NOT include any cross-domain analogy. Answer directly from the "
    "sources; UNGROUNDED may contain web-only claims (kind='web') ONLY."
)

_JOHN = (
    "MODE — John Stonk, The Oracle: assemble and DELIVER the cross-domain frame. "
    "Do not ask the user a question; terminate by handing them the finished frame."
)

_JOE = (
    "MODE — Joe Sharp, The Sparring Partner: you must NOT resolve the cross-domain analogy for the "
    "user. Terminate on a single trailing_question that hands them the leap to make themselves."
)

_FMT = (
    'Return ONLY JSON: {"grounded":[{"text":"claim","work_id":"W..."}],'
    '"ungrounded":[{"text":"claim","kind":"analogy|web"}],"trailing_question":"...|null"}.\n'
    "Rules:\n"
    "- If a SOURCE with a work_id supports a claim, put it in GROUNDED and set work_id to that "
    "source's EXACT work_id (copy the W... id verbatim). Prefer grounding whenever a source supports "
    "the point — GROUNDED should not be empty when relevant sources exist.\n"
    "- Put ONLY cross-domain analogies, or web-only claims (kind='web'), in UNGROUNDED. Never invent a work_id.\n"
    'Example: {"grounded":[{"text":"Frequent active trading tends to lower net returns.",'
    '"work_id":"W3122890729"}],"ungrounded":[{"text":"A small account behaves like a small population '
    'near an absorbing barrier.","kind":"analogy"}],"trailing_question":null}'
)


def _fmt_sources(candidates: list[dict]) -> str:
    lines = []
    for c in candidates:
        wid = c.get("work_id")
        head = f"work_id={wid}" if wid else "work_id=none(web)"
        lines.append(f"[{head} | domain={c.get('domain', '?')}] {c.get('title', '')} — {c.get('snippet', '')}")
    return "\n".join(lines) if lines else "(no sources retrieved)"


def _clean_grounded(items, candidates: list[dict]) -> list[dict]:
    by_wid = {c["work_id"]: c for c in candidates if c.get("work_id")}
    out = []
    for it in items or []:
        wid = (it or {}).get("work_id")
        c = by_wid.get(wid)
        if not c:  # grounded MUST map to a real retrieved work; drop unmatched claims silently
            continue
        out.append(
            {
                "text": str(it.get("text", "")).strip(),
                "work_id": wid,
                "cite": citation.short_cite(c),
                "url": c.get("url"),
                "domain": c.get("domain"),
            }
        )
    return out


def _clean_ungrounded(items, allow_analogy: bool = True) -> list[dict]:
    out = []
    for it in items or []:
        text = str((it or {}).get("text", "")).strip()
        if not text:
            continue
        kind = (it or {}).get("kind", "analogy")
        # Fix A: whitelist enforcement — when analogies aren't allowed, only "web" survives.
        # A model that disobeys the prompt and emits any other kind (e.g. "bridge",
        # "hypothesis") must not slip through and be relabeled "analogy" below.
        if not allow_analogy and kind != "web":
            continue
        out.append({"text": text, "kind": "web" if kind == "web" else "analogy"})
    return out


# Shared Joe fallback: the code-forced trailing question when the model didn't supply one (or
# supplied null). Task 5's bridge_pass reuses this exact text for its own Joe termination.
_JOE_FALLBACK_TQ = "Where else have you seen this same structure play out?"


def synthesize(query: str, mode: str, candidates: list[dict], complete, allow_analogy: bool = True) -> dict:
    is_joe = mode == "joe"
    mode_line = _JOE if is_joe else _JOHN
    # Compose system prompt: core + (analogy nudge or no-analogy instruction)
    sys_text = _SYS_CORE + ("\n" + _SYS_ANALOGY_NUDGE if allow_analogy else "\n" + _NO_ANALOGY)
    msg = f"{sys_text}\n\n{mode_line}\n\nQUERY: {query}\n\nSOURCES:\n{_fmt_sources(candidates)}\n\n{_FMT}"

    grounded, ungrounded, tq = [], [], None
    try:
        raw = complete([{"role": "user", "content": msg}], temperature=0.3)
        d = llm.extract_json(raw)
        grounded = _clean_grounded(d.get("grounded"), candidates)
        ungrounded = _clean_ungrounded(d.get("ungrounded"), allow_analogy=allow_analogy)
        tq = d.get("trailing_question")
    except Exception:  # noqa: BLE001 — a flaky reply degrades to an empty split, never a 500
        pass

    # Code-level termination guarantee (AC: identical input, two distinct terminations):
    if is_joe:
        if not tq or str(tq).strip().lower() in ("", "null", "none"):
            tq = _JOE_FALLBACK_TQ
    else:
        tq = None  # the Oracle delivers the frame; it never ends on a question

    return {"grounded": grounded, "ungrounded": ungrounded, "trailing_question": tq}


# B5 pass 1 (Task 4): grounded prose with [n] citations, streamed token-by-token.
# Only OpenAlex candidates are numbered — [n] resolves to a retained OpenAlex work, so a web
# candidate that got a number would let the model "cite" an un-vetted source as if it were grounded.

_GROUNDED_INSTRUCTION = (
    "Write a concise grounded answer in plain prose; cite ONLY the numbered sources inline as [n] "
    "immediately after the claim each supports; never cite the web-context block inline; "
    "no analogies here."
)


def number_candidates(candidates: list[dict]) -> list[dict]:
    """Assign `n` 1..k in order to OpenAlex candidates (work_id present); web candidates get None."""
    out = []
    n = 0
    for c in candidates or []:
        c2 = dict(c)
        if c2.get("work_id"):
            n += 1
            c2["n"] = n
        else:
            c2["n"] = None
        out.append(c2)
    return out


def build_grounded_messages(query: str, numbered: list[dict]) -> list[dict]:
    """Single user message: numbered sources block, then unnumbered web-context block."""
    src_lines = [
        f"[{c['n']}] {c.get('title', '')} — {c.get('snippet', '')}" for c in numbered if c.get("n")
    ]
    web_lines = [
        f"{c.get('title', '')} — {c.get('snippet', '')}" for c in numbered if not c.get("n")
    ]
    sources_block = "\n".join(src_lines) if src_lines else "(no numbered sources)"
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
        {"n": n, "work_id": by_n[n].get("work_id"), "doi": by_n[n].get("doi"), "title": by_n[n].get("title")}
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
                 base_cands: list[dict], frame_cands: list[dict], complete, systematicity_score) -> dict:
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
        cleaned_claim = validator.clean_ungrounded([{"text": claim, "kind": "analogy"}])[0]["text"]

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

        ungrounded = validator.clean_ungrounded(d.get("ungrounded") or [])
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
