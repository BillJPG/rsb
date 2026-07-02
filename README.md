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
