# RSB (placeholder name) — M0 demo

Discovery-oriented research chat with a live knowledge graph. Chat is the primary surface; the graph
is a companion panel that grows as the conversation proceeds. Two answer modes; every answer visibly
separates **grounded** facts (backed by an OpenAlex `work_id`) from **ungrounded** cross-domain
analogies. Spec: `../RSB_M0_demo_claude_code_brief.md`.

> Standalone — recycles proven pieces of Bigbrain (LLM chokepoint, SQLite, OpenAlex client,
> citations) but is not wired to it. `rsb` is a placeholder name.

## Backend flow (LangGraph)

```
query → gate (tag+log only) → retrieve (OpenAlex + Tavily, one blended set)
      → synthesize (two modes; grounded/ungrounded split) → kg_write → render
```

- **John Stonk (Oracle)** delivers the assembled cross-domain frame.
- **Joe Sharp (Sparring Partner, default)** ends on a trailing question and does not resolve the
  analogy for you. The grounded/ungrounded split holds in BOTH modes — enforced in `synth.py`, not
  left to the prompt.

## Run

```bash
cd rsb
python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"

# offline self-check — no network/keys needed
pytest

# serve (needs OPENALEX_API_KEY in .env for grounded citations; Ollama for the LLM)
cp .env.example .env   # then fill keys
uvicorn app.main:app --reload --port 8080
```

## API

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/chat` | `{query, mode?, provider?, model?, thread_id?}` → split answer + graph delta |
| GET | `/graph?thread_id=` | `{nodes, edges}` for the graph panel |
| GET | `/providers` | provider/model registry for the picker |
| GET | `/threads`, `/threads/{id}` | session list + one thread's messages |

## Not built (roadmap — seams only)

Lane-based routing, push-on-insertion, graduation trigger, blinded eval harness, global graph view,
frame-conditioned retrieval (`embedding.conditioning='frame'`). Frontend (chat + react-force-graph)
is the next phase.

## v2 ops foundations (Phase 1)

- **Tracing (B11):** every pipeline stage writes a `trace` row. Inspect a run:
  `GET /trace/{trace_id}` (the trace_id is in every `/chat` response / `done` SSE payload).
  Per-stage p50/p95: `GET /admin/latency`.
- **Feedback (B10):** `POST /feedback` `{pair_hash, surfaced_in, mode?, surprising?, useful?, dismissed?}`;
  rates: `GET /feedback/rates?group_by=surfaced_in,mode`.
- **Fixture mode (B12):** `RSB_FIXTURE_MODE=record` persists OpenAlex/Tavily responses;
  `RSB_FIXTURE_MODE=replay` serves them with networking disabled (missing fixture fails loudly).
- Regression: `.venv/bin/python -m pytest` (one command, from `rsb/`).

## v2 extractor core (Phase 2)

- **Extractor (B1):** `app/extractor.py` — `extract(text, complete)` → schema_tag + canonical
  skeleton (closed vocabulary, `app/schemalib.py`) + role bindings + operator/goal + per-field
  confidence. Unknowns land in `schema_gap_log` (report: `schemalib.gap_report`).
- **R2 gate:** `.venv/bin/python scripts/r2_suite.py` (real model; exit 1 = red = B3/B8 merges
  blocked). Live pytest form: `pytest -m r2`. Report: `reports/r2_report.json`.
- **R3 model-ceiling:** `scripts/r3_ceiling.py generate` → blinded `reports/r3_rating_sheet.md`;
  rate, save `reports/r3_ratings.json`, then `scripts/r3_ceiling.py score --ratings …`.

## v2 pipeline spine (Phase 3a)

**Pipeline order:** `gate → extract → retrieve → synthesize → kg_write`

- **Gate (B6):** Initial lane + operator extraction from query text. Returns `lane`/`operator`/`confidence`/
  `query_id` — it does not extract a schema tag or goal; there is no `structured_tag`.
- **Extract (B1):** Single extraction pass. The extractor's OPERATOR takes precedence over the gate's; a
  disagreement logs one row to `operator_disagreement_log`. Extraction failure surfaces gracefully in
  trace (never 500) with SSE `extracted` label marking source (gate vs node).
- **Retrieve (B4):** OpenAlex + Tavily retrieval blended per candidate — unchanged from M0. Relevance
  filtering (Fix-B) is Phase 3b, not yet built.
- **Synthesize (B5):** Grounded/ungrounded split enforced; two modes (John/Joe); streaming parity across `/chat` + `/chat/stream`.
- **KG Write (B7):** Persists topic+work nodes and edges to SQLite; topic nodes carry
  `schema_tag`/`skeleton_json`/`schema_lib_version`.

**Lane routing (Phase 3a):**
- **Lane A (suppress+opt-in):** High-confidence extractions → synthesis skips ungrounded analogies unless `opt_in_analogy=true`.
- **Low-conf→B:** Lower-confidence extractions route to Lane B (full synthesis, ungrounded included).

**Chat parameters:**
- `operator`, `goal` — applied inside the `extract` node (override beats extractor+gate). Dropped if
  extraction fails — no fallback-on-failure yet (see OPEN_QUESTIONS.md).
- `opt_in_analogy` — Lane A only; allow ungrounded analogies in synthesis (default: false for high-conf).
- Both `/chat` and `/chat/stream` paths support these parameters.

**Extraction model config:**
- `extract_provider`, `extract_model` — env or /chat param; default `extract_model=qwen3.5:27b` (per R2 gate).
  Latency ≈10–200s/call; runs once per turn.
