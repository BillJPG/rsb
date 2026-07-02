import uuid
from datetime import datetime, timezone

# B2 schema library + CLOSED predicate vocabulary. The closed set is what makes "structural
# distance" structural instead of text cosine in disguise (spec B1). Extend ONLY via an explicit
# SCHEMA_LIB_VERSION bump — never ad hoc at extraction time.

SCHEMA_LIB_VERSION = "1"

PREDICATES: tuple[str, ...] = (
    "CAUSES", "PREVENTS", "AMPLIFIES", "DAMPENS", "DELAYS", "DEPLETES", "REPLENISHES",
    "COMPETES_FOR", "DIFFUSES_THROUGH", "THRESHOLD_TRIGGERS", "OSCILLATES_WITH",
    "LOCKS_IN", "CASCADES_TO", "SELECTS_FOR", "OTHER_RELATION",
)

# Seed archetypes (systems archetypes + TRIZ, spec B2). Descriptions are prompt fodder for B1.
SCHEMAS: dict[str, str] = {
    "oscillation": "state repeatedly overshoots and reverses around a set point via delayed corrective feedback",
    "cascade": "a local change propagates through connected elements, each triggering the next",
    "equilibrium": "opposing flows balance into a stable state; perturbations decay back",
    "resource-competition": "multiple consumers draw on one limited resource; one's gain is another's loss",
    "tipping-point": "gradual pressure crosses a threshold beyond which change is abrupt and self-sustaining",
    "arms-race": "two parties escalate in response to each other; relative position stays static",
    "tragedy-of-commons": "individually rational overuse collectively depletes a shared resource",
    "bottleneck": "overall throughput is limited by the single scarcest stage or resource",
    "diffusion": "something spreads through a medium or network from high to low concentration",
    "gamblers-ruin": "a bounded random walk hits an absorbing barrier; small reserves die first",
    "lock-in": "early advantage compounds until switching becomes prohibitively costly",
    "bullwhip": "delayed/distorted feedback amplifies small downstream changes into large upstream swings",
}

# free-text relation -> canonical predicate. Keyed lowercase; underscores/hyphens/spaces collapsed.
_RELATION_SYNONYMS: dict[str, str] = {
    "leads to": "CAUSES", "triggers": "CAUSES", "produces": "CAUSES", "results in": "CAUSES",
    "blocks": "PREVENTS", "inhibits": "PREVENTS", "suppresses": "PREVENTS",
    "reinforces": "AMPLIFIES", "increases": "AMPLIFIES", "intensifies": "AMPLIFIES",
    "reduces": "DAMPENS", "attenuates": "DAMPENS", "buffers": "DAMPENS",
    "lags": "DELAYS", "postpones": "DELAYS",
    "drains": "DEPLETES", "consumes": "DEPLETES", "exhausts": "DEPLETES",
    "restores": "REPLENISHES", "refills": "REPLENISHES",
    "competes with": "COMPETES_FOR", "rivals": "COMPETES_FOR",
    "spreads through": "DIFFUSES_THROUGH", "propagates through": "DIFFUSES_THROUGH",
    "tips into": "THRESHOLD_TRIGGERS", "crosses threshold": "THRESHOLD_TRIGGERS",
    "crosses a threshold": "THRESHOLD_TRIGGERS",
    "oscillates": "OSCILLATES_WITH", "cycles with": "OSCILLATES_WITH",
    "entrenches": "LOCKS_IN", "locks in": "LOCKS_IN",
    "cascades": "CASCADES_TO", "cascades into": "CASCADES_TO",
    "selects": "SELECTS_FOR", "favors": "SELECTS_FOR",
}

_SCHEMA_ALIASES: dict[str, str] = {
    "tipping point": "tipping-point",
    "tragedy of the commons": "tragedy-of-commons",
    "tragedy of commons": "tragedy-of-commons",
    "gambler's ruin": "gamblers-ruin",
    "gamblers ruin": "gamblers-ruin",
    "resource competition": "resource-competition",
    "arms race": "arms-race",
    "delayed-feedback-overshoot": "bullwhip",
    "delayed feedback overshoot": "bullwhip",
    "bullwhip effect": "bullwhip",
    "lock in": "lock-in",
}


def _clean(s: str) -> str:
    return " ".join((s or "").strip().lower().replace("_", " ").replace("-", " ").split())


def normalize_relation(raw: str) -> str:
    cleaned = _clean(raw)
    canon = cleaned.upper().replace(" ", "_")
    if canon in PREDICATES:
        return canon
    return _RELATION_SYNONYMS.get(cleaned, "OTHER_RELATION")


def normalize_schema_tag(raw: str) -> str:
    cleaned = _clean(raw)
    kebab = cleaned.replace(" ", "-")
    if kebab in SCHEMAS:
        return kebab
    return _SCHEMA_ALIASES.get(cleaned, "other")


def log_gap(conn, kind: str, raw: str, context: str = "", user_id: str = "local") -> None:
    if conn is None:
        return
    conn.execute(
        "INSERT INTO schema_gap_log(id,user_id,kind,raw,context,schema_lib_version,ts) "
        "VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), user_id, kind, raw, context, SCHEMA_LIB_VERSION,
         datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()


def gap_report(conn) -> list[dict]:
    rows = conn.execute(
        "SELECT kind, raw, COUNT(*) AS n FROM schema_gap_log "
        "GROUP BY kind, raw ORDER BY n DESC, raw"
    ).fetchall()
    return [dict(r) for r in rows]
