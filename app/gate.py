import uuid
from datetime import datetime, timezone

from . import llm
from .config import settings

# Query-type gate — BRANCHES BEHAVIOR (B6: low-confidence → Lane B) + LOGS.
# Lane assignment drives fallback behavior: < gate_conf_threshold defaults to B (safe fail-safe).

_PROMPT = """Classify this research query. Return ONLY JSON, no prose:
{"lane":"A|B|C","operator":"enumerate|impact|compare|design|mechanism","confidence":0.0-1.0}
Lanes: A = lookup / enumerate / impact-survey; B = compare / design / how-to; C = mechanism / why / dynamics.
Query: __QUERY__"""


def classify(conn, query: str, complete, user_id: str = "local") -> dict:
    lane, operator, conf = "B", "mechanism", 0.0
    try:
        raw = complete(
            [{"role": "user", "content": _PROMPT.replace("__QUERY__", query)}],
            temperature=0.0,
        )
        d = llm.extract_json(raw)
        lane = str(d.get("lane", "B")).strip()[:1].upper()
        if lane not in ("A", "B", "C"):
            lane = "B"
        operator = str(d.get("operator", "mechanism")).strip() or "mechanism"
        conf = float(d.get("confidence", 0.0))
    except Exception:  # noqa: BLE001 — coarse accuracy is acceptable; never fail the turn on the gate
        pass
    # spec B6: low-confidence defaults to Lane B (domain answer first, bridge only as garnish)
    if conf < settings.gate_conf_threshold:
        lane = "B"
    qid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO query_log(id,query,lane,operator,confidence,ts,user_id) VALUES(?,?,?,?,?,?,?)",
        (qid, query, lane, operator, conf, datetime.now(timezone.utc).isoformat(), user_id),
    )
    conn.commit()
    return {"lane": lane, "operator": operator, "confidence": conf, "query_id": qid}
