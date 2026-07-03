import re

from . import citation, llm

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
            tq = "Where else have you seen this same structure play out?"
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
