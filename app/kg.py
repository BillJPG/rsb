import hashlib
import json
from datetime import datetime, timezone


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _topic_id(thread_id: str, query: str) -> str:
    # Scoped to the thread: the graph panel is a per-session neighborhood, so each session owns its
    # topic (and work) nodes. Un-scoped ids let a repeated query's topic stick to the first thread,
    # fragmenting later sessions' graphs (idempotent upsert never rewrites thread_id).
    return f"{thread_id}:topic:" + hashlib.sha1(query.strip().lower().encode()).hexdigest()[:12]


def _upsert_node(conn, node_id, thread_id, *, label, kind, domain, work_id, url, user_id="local",
                 schema_tag=None, skeleton_json=None, schema_lib_version=None) -> None:
    conn.execute(
        "INSERT INTO kg_node(id,thread_id,label,kind,domain,work_id,url,provenance_json,created_at,user_id,"
        "schema_tag,skeleton_json,schema_lib_version) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
        "label=excluded.label, domain=excluded.domain, url=excluded.url, "
        "schema_tag=COALESCE(excluded.schema_tag, kg_node.schema_tag), "
        "skeleton_json=COALESCE(excluded.skeleton_json, kg_node.skeleton_json), "
        "schema_lib_version=COALESCE(excluded.schema_lib_version, kg_node.schema_lib_version)",
        (node_id, thread_id, label, kind, domain, work_id, url, None, _now(), user_id,
         schema_tag, skeleton_json, schema_lib_version),
    )


def _upsert_edge(conn, src, dst, kind, thread_id, prov, user_id="local") -> None:
    eid = f"{src}->{dst}:{kind}"
    conn.execute(
        "INSERT OR IGNORE INTO kg_edge(id,thread_id,src,dst,kind,provenance_json,created_at,user_id) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (eid, thread_id, src, dst, kind, json.dumps(prov) if prov else None, _now(), user_id),
    )


def write_turn(conn, thread_id: str, query: str, grounded: list[dict], candidates: list[dict],
               user_id: str = "local", extraction: dict | None = None) -> str:
    """Idempotent per-turn KG write: topic node + grounded work nodes + edges. Returns topic id.

    Adds at most one `cross_domain` edge per turn — the emphasized dashed bridge the UI highlights —
    between the first pair of grounded works whose OpenAlex domains differ.
    Also adds at most one `then_asked` edge per turn, from the thread's previous topic to this one,
    recording the ordered inquiry trail the graph renders as a solid arrow.
    ponytail: one bridge/turn (first differing pair); real community-detection clustering is roadmap.
    """
    grounded_wids = {g.get("work_id") for g in grounded}
    cand_by_wid = {c["work_id"]: c for c in candidates if c.get("work_id")}

    topic_domain = "query"
    for g in grounded:
        c = cand_by_wid.get(g.get("work_id"))
        if c and c.get("domain"):
            topic_domain = c["domain"]
            break

    tid = _topic_id(thread_id, query)

    # Find the previous topic node (before upserting current one) for then_asked edge
    prev_topic = conn.execute(
        "SELECT id FROM kg_node WHERE thread_id=? AND kind='topic' AND id!=? "
        "ORDER BY created_at DESC, rowid DESC LIMIT 1",
        (thread_id, tid),
    ).fetchone()

    _upsert_node(conn, tid, thread_id, label=query[:60], kind="topic",
                 domain=topic_domain, work_id=None, url=None, user_id=user_id,
                 schema_tag=extraction["schema_tag"] if extraction else None,
                 skeleton_json=json.dumps(extraction["skeleton"]) if extraction else None,
                 schema_lib_version=extraction["schema_lib_version"] if extraction else None)

    # ordered inquiry trail: previous question -> this one (idempotent via INSERT OR IGNORE)
    if prev_topic is not None:
        _upsert_edge(conn, prev_topic["id"], tid, "then_asked", thread_id, {}, user_id=user_id)

    work_domains: list[tuple[str, str]] = []
    for g in grounded:
        wid = g.get("work_id")
        c = cand_by_wid.get(wid)
        if not c:
            continue
        node_id = f"{thread_id}:{wid}"  # thread-scoped node; work_id column keeps the raw OpenAlex id
        _upsert_node(conn, node_id, thread_id, label=(c.get("title") or wid)[:60], kind="work",
                     domain=c.get("domain") or "unknown", work_id=wid, url=c.get("url"), user_id=user_id)
        _upsert_edge(conn, tid, node_id, "query_work", thread_id, {"grounds": (g.get("text") or "")[:200]},
                     user_id=user_id)
        work_domains.append((node_id, c.get("domain") or "unknown"))

    for i in range(len(work_domains)):
        for j in range(i + 1, len(work_domains)):
            if work_domains[i][1] != work_domains[j][1]:
                _upsert_edge(conn, work_domains[i][0], work_domains[j][0], "cross_domain", thread_id, {},
                             user_id=user_id)
                conn.commit()
                return tid

    conn.commit()
    return tid


def get_graph(conn, thread_id: str | None = None) -> dict:
    nq = "SELECT id,label,kind,domain,work_id,url,schema_tag,skeleton_json,schema_lib_version FROM kg_node"
    eq = "SELECT src,dst,kind FROM kg_edge"
    args: tuple = ()
    if thread_id:
        nq += " WHERE thread_id=?"
        eq += " WHERE thread_id=?"
        args = (thread_id,)
    nodes = [dict(r) for r in conn.execute(nq, args).fetchall()]
    edges = [
        {"source": r["src"], "target": r["dst"], "kind": r["kind"]}
        for r in conn.execute(eq, args).fetchall()
    ]
    return {"nodes": nodes, "edges": edges}
