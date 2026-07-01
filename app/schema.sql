-- RSB M0 — unified schema. Chat is the primary surface; the KG grows alongside it.

CREATE TABLE IF NOT EXISTS thread (
  id          TEXT PRIMARY KEY,
  title       TEXT,
  mode        TEXT,              -- john | joe
  provider    TEXT,
  model       TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message (
  id                 TEXT PRIMARY KEY,
  thread_id          TEXT NOT NULL REFERENCES thread(id),
  role               TEXT NOT NULL,   -- user | assistant
  content            TEXT,            -- user query text (assistant uses the split fields below)
  grounded_json      TEXT,            -- [{text, work_id, cite, url, domain}]
  ungrounded_json    TEXT,            -- [{text, kind: 'analogy' | 'web'}]
  trailing_question  TEXT,            -- Joe Sharp mode only
  mode               TEXT,
  lane               TEXT,
  operator           TEXT,
  confidence         REAL,
  provider           TEXT,
  model              TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_message_thread ON message(thread_id, created_at);

-- Forward-compat embedding store. M0 writes nothing here; the conditioning column exists so the
-- future frame-conditioned retrieval path ('frame') slots in without a migration. M0 = 'base' only.
CREATE TABLE IF NOT EXISTS embedding (
  id           TEXT PRIMARY KEY,
  ref_type     TEXT NOT NULL,       -- 'message' | 'node'
  ref_id       TEXT NOT NULL,
  conditioning TEXT NOT NULL DEFAULT 'base' CHECK (conditioning IN ('base', 'frame')),
  dim          INTEGER,
  vector       BLOB,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kg_node (
  id               TEXT PRIMARY KEY,   -- work_id for works; 'topic:<hash>' for topics
  thread_id        TEXT,
  label            TEXT NOT NULL,
  kind             TEXT NOT NULL,      -- topic | work
  domain           TEXT,               -- OpenAlex field/domain — the node color key
  work_id          TEXT,
  url              TEXT,
  provenance_json  TEXT,
  created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kg_edge (
  id               TEXT PRIMARY KEY,   -- deterministic: '<src>-><dst>:<kind>' (idempotent upsert)
  thread_id        TEXT,
  src              TEXT NOT NULL,
  dst              TEXT NOT NULL,
  kind             TEXT NOT NULL,      -- query_work | topic_topic | cross_domain
  provenance_json  TEXT,
  created_at       TEXT NOT NULL
);

-- Tag-only query gate log. No behavior branches on this in M0; it is the empirical input for the
-- future push/graduation decision (lane distribution, esp. Lane C %), collected free during the demo.
CREATE TABLE IF NOT EXISTS query_log (
  id          TEXT PRIMARY KEY,
  query       TEXT NOT NULL,
  lane        TEXT,
  operator    TEXT,
  confidence  REAL,
  ts          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS citation (
  id           TEXT PRIMARY KEY,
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
  response_json TEXT NOT NULL,
  ts            TEXT NOT NULL
);
