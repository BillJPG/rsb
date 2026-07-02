import uuid
from datetime import datetime, timezone

from . import llm

# Query-type gate — TAG + LOG ONLY. Nothing branches on this in M0 (brief §4). It exists to log the
# lane distribution (esp. Lane C %), the empirical input for the future push/graduation decision.

_PROMPT = """Classify this research query. Return ONLY JSON, no prose:
{"lane":"A|B|C","operator":"enumerate|impact|compare|design|mechanism","confidence":0.0-1.0}
Lanes: A = lookup / enumerate / impact-survey; B = compare / design / how-to; C = mechanism / why / dynamics.
Query: __QUERY__"""


def classify(conn, query: str, complete, user_id: str = "local") -> dict:
    lane, operator, conf = "C", "mechanism", 0.0
    try:
        raw = complete(
            [{"role": "user", "content": _PROMPT.replace("__QUERY__", query)}],
            temperature=0.0,
        )
        d = llm.extract_json(raw)
        lane = str(d.get("lane", "C")).strip()[:1].upper()
        if lane not in ("A", "B", "C"):
            lane = "C"
        operator = str(d.get("operator", "mechanism")).strip() or "mechanism"
        conf = float(d.get("confidence", 0.0))
    except Exception:  # noqa: BLE001 — coarse accuracy is acceptable; never fail the turn on the gate
        pass
    conn.execute(
        "INSERT INTO query_log(id,query,lane,operator,confidence,ts,user_id) VALUES(?,?,?,?,?,?,?)",
        (str(uuid.uuid4()), query, lane, operator, conf,
         datetime.now(timezone.utc).isoformat(), user_id),
    )
    conn.commit()
    return {"lane": lane, "operator": operator, "confidence": conf}
