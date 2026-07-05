-- RSB M0 — unified schema. Chat is the primary surface; the KG grows alongside it.

CREATE TABLE IF NOT EXISTS thread (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL DEFAULT 'local',
  title       TEXT,
  mode        TEXT,              -- john | joe
  provider    TEXT,
  model       TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL DEFAULT 'local',
  thread_id          TEXT NOT NULL REFERENCES thread(id),
  role               TEXT NOT NULL,   -- user | assistant
  content            TEXT,            -- user query text (assistant uses the split fields below)
  grounded_json      TEXT,            -- {"segments":[{text,citations:[n]}], "citations":[{n,work_id,doi,title}]} (v2 two-pass shape)
  ungrounded_json    TEXT,            -- [{text, kind: 'analogy' | 'web'}]
  bridge_json        TEXT,            -- {claim,kind,far_domain,systematicity,pair_hash,endpoints?} or NULL
  followups_json     TEXT,            -- [str, ...] related follow-up questions
  bridge_note        TEXT,            -- honest "bridge search didn't complete" note, or NULL
  citation_check_json TEXT,           -- {"markers":[{n,verdict}],"faithfulness":float} or NULL
  trailing_question  TEXT,            -- Joe Sharp mode only
  mode               TEXT,
  lane               TEXT,
  operator           TEXT,
  confidence         REAL,
  trace_id           TEXT,
  provider           TEXT,
  model              TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_message_thread ON message(thread_id, created_at);

-- Forward-compat embedding store. M0 writes nothing here; the conditioning column exists so the
-- future frame-conditioned retrieval path ('frame') slots in without a migration. M0 = 'base' only.
CREATE TABLE IF NOT EXISTS embedding (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL DEFAULT 'local',
  ref_type     TEXT NOT NULL,       -- 'message' | 'node'
  ref_id       TEXT NOT NULL,
  conditioning TEXT NOT NULL DEFAULT 'base' CHECK (conditioning IN ('base', 'frame')),
  dim          INTEGER,
  vector       BLOB,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kg_node (
  id               TEXT PRIMARY KEY,   -- work_id for works; 'topic:<hash>' for topics
  user_id          TEXT NOT NULL DEFAULT 'local',
  thread_id        TEXT,
  label            TEXT NOT NULL,
  kind             TEXT NOT NULL,      -- topic | work
  domain           TEXT,               -- OpenAlex field/domain — the node color key
  work_id          TEXT,
  url              TEXT,
  provenance_json  TEXT,
  schema_tag         TEXT,               -- B7: extractor tag (push matching key)
  skeleton_json      TEXT,               -- canonical skeleton, JSON
  schema_lib_version TEXT,               -- library version the tag was made under
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kg_edge (
  id               TEXT PRIMARY KEY,   -- deterministic: '<src>-><dst>:<kind>' (idempotent upsert)
  user_id          TEXT NOT NULL DEFAULT 'local',
  thread_id        TEXT,
  src              TEXT NOT NULL,
  dst              TEXT NOT NULL,
  kind             TEXT NOT NULL,      -- query_work | then_asked | cross_domain
  provenance_json  TEXT,
  created_at       TEXT NOT NULL
);

-- Tag-only query gate log. No behavior branches on this in M0; it is the empirical input for the
-- future push/graduation decision (lane distribution, esp. Lane C %), collected free during the demo.
CREATE TABLE IF NOT EXISTS query_log (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL DEFAULT 'local',
  query       TEXT NOT NULL,
  lane        TEXT,
  operator    TEXT,
  confidence  REAL,
  ts          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS citation (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL DEFAULT 'local',
  source_name  TEXT,
  authors_json TEXT,
  year         INTEGER,
  title        TEXT,
  venue        TEXT,
  doi          TEXT,
  url          TEXT,
  retrieved_at TEXT
);

-- Stage cache: rehearsed-query OpenAlex results, to guard against latency/rate-limits on stage.
CREATE TABLE IF NOT EXISTS openalex_cache (
  query         TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL DEFAULT 'local',
  response_json TEXT NOT NULL,
  ts            TEXT NOT NULL
);

-- Phase 2: fetched-page cache (clean Trafilatura text), TTL-checked in app/fetch.py.
CREATE TABLE IF NOT EXISTS page_cache (
  url     TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'local',
  text    TEXT NOT NULL,
  ts      TEXT NOT NULL
);

-- v2 ops foundations ------------------------------------------------------

-- B11: every LangGraph node persists one row per stage; trace_id groups a run.
CREATE TABLE IF NOT EXISTS trace (
  id           TEXT PRIMARY KEY,
  trace_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL DEFAULT 'local',
  stage        TEXT NOT NULL,
  input_digest TEXT,
  output_json  TEXT,
  model        TEXT,
  tokens_in    INTEGER,   -- NULL until llm.complete returns usage; never fabricated
  tokens_out   INTEGER,
  latency_ms   REAL NOT NULL,
  ts           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trace_tid ON trace(trace_id);
CREATE INDEX IF NOT EXISTS idx_trace_stage ON trace(stage);

-- B10: feedback on surfaced bridges. B9 (graduation) and R1 (eval) both read this.
CREATE TABLE IF NOT EXISTS bridge_feedback (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL DEFAULT 'local',
  pair_hash   TEXT NOT NULL,
  surfaced_in TEXT NOT NULL CHECK (surfaced_in IN ('laneC','laneB','laneA_optin','push')),
  mode        TEXT,
  surprising  INTEGER,           -- 1 | 0 | NULL (untapped)
  useful      INTEGER,           -- 1 | 0 | NULL (untapped)
  dismissed   INTEGER NOT NULL DEFAULT 0,
  note        TEXT,
  ts          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_pair ON bridge_feedback(pair_hash);

-- B8 push dedup/cooldown ledger: a (pair_hash, user) is pushed at most once per
-- cooldown window, never again after dismissal.
CREATE TABLE IF NOT EXISTS bridge_surfaced (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL DEFAULT 'local',
  pair_hash   TEXT NOT NULL,
  surfaced_at TEXT NOT NULL,
  dismissed   INTEGER NOT NULL DEFAULT 0,
  session_id  TEXT
);
CREATE INDEX IF NOT EXISTS idx_surfaced_pair ON bridge_surfaced(pair_hash, user_id);

-- B12: record/replay store for external retrieval calls (RSB_FIXTURE_MODE).
CREATE TABLE IF NOT EXISTS fixture (
  key           TEXT PRIMARY KEY,   -- '<service>:<sha1(request_json)>'
  service       TEXT NOT NULL,      -- 'openalex' | 'tavily'
  request_json  TEXT NOT NULL,
  response_json TEXT NOT NULL,
  ts            TEXT NOT NULL
);

-- B2: extraction gap ledger — unknown schemas / unmappable relations, never force-fit (log-and-surface).
CREATE TABLE IF NOT EXISTS schema_gap_log (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL DEFAULT 'local',
  kind               TEXT NOT NULL CHECK (kind IN ('schema','relation')),
  raw                TEXT NOT NULL,
  context            TEXT,
  schema_lib_version TEXT NOT NULL,
  ts                 TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gap_raw ON schema_gap_log(kind, raw);

-- B1: extractor-vs-gate operator disagreements (extractor wins; rate = gate-quality metric for R4).
CREATE TABLE IF NOT EXISTS operator_disagreement_log (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL DEFAULT 'local',
  query_id  TEXT,
  gate_op   TEXT,
  extractor_op TEXT,
  ts        TEXT NOT NULL
);

-- B5: citation-integrity violations caught by validator.clean (orphan markers, markers leaking into
-- ungrounded text, missing kind labels) — log-and-surface, never a crash.
CREATE TABLE IF NOT EXISTS citation_integrity_log (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL DEFAULT 'local',
  kind      TEXT NOT NULL,      -- orphan_marker | marker_in_ungrounded | missing_kind
  detail    TEXT,
  ts        TEXT NOT NULL
);
