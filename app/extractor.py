from . import llm, schemalib

# B1 — THE crux. Extracts causal STRUCTURE (schema_tag + canonical skeleton + role bindings +
# operator + goal), never topic. Pure function: LLM injected as `complete`, DB optional (gap
# logging). Runs identically at query-time and insertion-time (hard mode = no clarify; clarify
# chips are a UI affordance wired in Phase 3, never a dependency of extraction).

OPERATORS: tuple[str, ...] = (
    "mechanism", "cause", "predict", "control", "enumerate", "compare", "design", "impact", "lookup",
)
GOALS: tuple[str, ...] = ("stabilize", "maximize", "prevent", "explain", "decide")

_CONF_FIELDS = ("schema_tag", "skeleton", "role_bindings", "operator", "goal")


def _prompt(text: str) -> str:
    schemas = "\n".join(f"- {tag}: {desc}" for tag, desc in schemalib.SCHEMAS.items())
    preds = ", ".join(p for p in schemalib.PREDICATES if p != "OTHER_RELATION")
    return (
        "You extract the causal STRUCTURE of a text, not its topic.\n\n"
        f"SCHEMA LIBRARY (pick the single best schema_tag, or \"other\" if none fits — never force-fit):\n{schemas}\n\n"
        f"RELATION VOCABULARY (every skeleton relation MUST come from this list):\n{preds}\n\n"
        f"OPERATORS: {' | '.join(OPERATORS)}\n"
        f"GOALS: {' | '.join(GOALS)}\n\n"
        "Extract at a level general enough to cross domains but specific enough that a match is "
        "non-trivial: 'a system with feedback' matches everything and is useless — name the roles "
        "and chain 2-5 relations that carry the causal story.\n\n"
        'Return ONLY JSON:\n'
        '{"schema_tag":"...",'
        '"skeleton":[{"relation":"CAUSES","args":["roleA","roleB"]}],'
        '"role_bindings":{"roleA":"what fills it in THIS text"},'
        '"operator":"...","goal":"...",'
        '"confidence":{"schema_tag":0.0,"skeleton":0.0,"role_bindings":0.0,"operator":0.0,"goal":0.0}}\n\n'
        f"TEXT: {text}"
    )


def _conf(raw) -> dict:
    out = {}
    raw = raw if isinstance(raw, dict) else {}
    for f in _CONF_FIELDS:
        try:
            v = float(raw.get(f))
        except (TypeError, ValueError):
            v = 0.0
        if v != v:  # NaN — explicit, not an accident of max/min ordering
            v = 0.0
        out[f] = min(1.0, max(0.0, v))
    return out


def extract(text: str, complete, conn=None, user_id: str = "local") -> dict:
    raw = complete([{"role": "user", "content": _prompt(text)}], temperature=0.0)
    d = llm.extract_json(raw)  # raises ValueError on garbage — log-and-surface, caller decides

    raw_tag = str(d.get("schema_tag", ""))
    tag = schemalib.normalize_schema_tag(raw_tag)
    if tag == "other" and raw_tag.strip():  # absent field = model omission, not a library gap — only log real unknowns
        schemalib.log_gap(conn, "schema", raw_tag, context=text[:200], user_id=user_id)

    skel_raw = d.get("skeleton") or []
    if not isinstance(skel_raw, list):
        raise ValueError(f"malformed skeleton: expected list, got {type(skel_raw).__name__}")
    skeleton = []
    for item in skel_raw:
        if not isinstance(item, dict):
            raise ValueError("malformed skeleton item: expected object")
        raw_rel = str(item.get("relation", ""))
        rel = schemalib.normalize_relation(raw_rel)
        if rel == "OTHER_RELATION" and raw_rel.strip():  # absent field = model omission, not a library gap — only log real unknowns
            schemalib.log_gap(conn, "relation", raw_rel, context=text[:200], user_id=user_id)
        args = [str(a) for a in (item.get("args") or [])]
        skeleton.append({"relation": rel, "args": args})

    rb = d.get("role_bindings")
    operator = str(d.get("operator", "")).strip().lower()
    goal = str(d.get("goal", "")).strip().lower()
    return {
        "schema_tag": tag,
        "skeleton": skeleton,
        "role_bindings": rb if isinstance(rb, dict) else {},
        "operator": operator if operator in OPERATORS else "mechanism",
        "goal": goal if goal in GOALS else "explain",
        "confidence": _conf(d.get("confidence")),
        "schema_lib_version": schemalib.SCHEMA_LIB_VERSION,
    }
