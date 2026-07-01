# RSB — Handoff (2026-07-02)

Standalone M0 demo: a discovery-oriented research chat with a live knowledge graph. **Not wired to
Bigbrain** — it recycles a few proven patterns (LLM chokepoint, SQLite, OpenAlex client, citations)
but is its own app under `Parameter/rsb/`. `rsb` is a placeholder name (not yet chosen).

Spec: [`../RSB_M0_demo_claude_code_brief.md`](../RSB_M0_demo_claude_code_brief.md). UI source of truth:
the claude.ai/design project `RSB Chat.dc.html` (imported via the DesignSync MCP), ported faithfully.

## North Star (enforced in code, not a feature)

Never present an unproven cross-domain analogy as fact. **Grounded** claims (each backed by an OpenAlex
`work_id`) are held apart from **ungrounded** ones (cross-domain analogies / web-only) — a hard UI
boundary. Two modes:

- **John Stonk — The Oracle**: delivers the assembled cross-domain frame.
- **Joe Sharp — The Sparring Partner** (default): ends on a trailing question and does **not** resolve
  the analogy for the user.

The split and the per-mode termination are guaranteed in `app/synth.py`, not trusted to the prompt.

## Architecture

```
POST /chat  (LangGraph StateGraph, app/pipeline.py)
  gate      app/gate.py      classify {lane A|B|C, operator, confidence} — TAG + LOG ONLY (query_log)
  retrieve  app/retrieve.py  OpenAlex (grounded) + Tavily (web) → one blended candidate set
  synthesize app/synth.py    two modes; {grounded[], ungrounded[], trailing_question}
  kg_write  app/kg.py        upsert topic + grounded-work nodes + edges (1 cross_domain edge/turn)

POST /chat/stream  (app/stream.py, SSE) — same steps, streamed as stage events → done(card+graph)
```

- **LLM** `app/llm.py`: single chokepoint. `PROVIDERS` registry (config.py) — ollama (default, no key),
  anthropic, openai, google, all via one OpenAI-compatible path **except** ollama, which uses native
  `/api/chat` with `think:false` (see Gotchas). `extract_json` repairs truncated/fenced model JSON.
- **DB** `app/schema.sql`: `thread`, `message` (grounded/ungrounded/tq split columns), `kg_node`,
  `kg_edge`, `query_log`, `citation`, `openalex_cache` (stage cache), and a forward-compat `embedding`
  table with a `conditioning` column (M0 writes nothing — `'base'`/`'frame'` seam).
- **Frontend** `frontend/` (Vite + React + TS): `App.tsx` (chat + sidebar + composer + right panel),
  `GraphPanel.tsx` (react-force-graph-2d, domain-colored, dashed cross_domain bridge, click→provenance),
  `api.ts` (`streamChat` reads the SSE body stream — EventSource is GET-only). Dark glass theme in
  `theme.ts`. Deep-link `/?t=<thread_id>` opens a session on load.

## Status — DONE + verified

- 4/4 pytest (`tests/test_pipeline.py`): two-mode termination, grounded-must-map-to-a-real-work,
  KG cross-domain edge + idempotency, `extract_json` truncation repair. Runs fully offline (stub deps).
- Browser-verified end-to-end on real Ollama (qwen3.5:9b): grounded citations (e.g. Barber 2000 for
  "position sizing"), finance↔ecology cross-domain bridge in the graph, sessions, SSE streaming, two
  modes. `npm run build` clean (tsc strict + vite).

## Run

```bash
cd Parameter/rsb
python -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]"
pytest                                              # offline self-check

cp .env.example .env                                # add OPENALEX_API_KEY for grounded citations
uvicorn app.main:app --port 8091                    # NOTE: 8080 is taken by Bigbrain on this box

cd frontend && npm install && npm run dev           # proxies to :8091 (vite.config.ts)
# open http://localhost:5173
```

`.env` is gitignored. For the demo we reused Bigbrain's `OPENALEX_API_KEY`. Good demo queries are
**research-flavored** ("small-account position sizing for day trading" grounds Barber 2000); vague
questions ("where do I begin") ground nothing — that is honest, not a bug.

## Gotchas / lessons (bugs found while running — all fixed)

1. **qwen3.x latency**: OpenAI-compat `/v1` silently ignores `think:false` → reasoning models dump
   thousands of tokens → a turn took >220s. Fixed by using Ollama **native `/api/chat`** with
   `think:false` for the `ollama` provider (`PROVIDERS.ollama.kind == "ollama_native"`). This is the
   same gotcha Bigbrain's `llm.py` documents — don't drop it when recycling.
2. **Truncated JSON**: qwen (think:false) sometimes omits the final `}`. `llm.extract_json` now
   balances braces/brackets outside strings and repairs truncation.
3. **KG graph fragmented per session**: topic node id was `hash(query)` (un-scoped) → a repeated query's
   topic stuck to the first thread (idempotent upsert never rewrites `thread_id`). Fixed by scoping node
   ids to the thread: `"{thread_id}:topic:…"`, `"{thread_id}:{work_id}"`.

## Known limitations / seams

- Streaming is **pipeline-stage** SSE, not token-by-token (the answer is a structured card; streaming
  half-parsed JSON would be noise). Token streaming is a later option if the card becomes prose.
- Clarify chips ("Big picture / Actually do it / Budget ~$5k") are **static** — backend-generated
  clarify chips are a seam.
- Cloud providers use the OpenAI-compat shim; native Anthropic/Google SDKs are a seam. Keys optional
  (picker marks "·no key").
- One sqlite connection per request (fine for a single-user demo).
- Design's palette/density/surface theming collapsed to one look (terminal · airy · glass).

## Do NOT build (roadmap — seams only, per brief)

Lane-based routing, push-on-insertion discovery, graduation trigger, three-arm blinded eval harness,
global graph view, frame-conditioned retrieval (`embedding.conditioning='frame'`).

## Next (owner's call)

1. Pick a real name (replace `rsb` placeholder).
2. Rehearse demo queries + rely on `openalex_cache` for stage safety.
3. Optional: serve the built frontend from FastAPI `StaticFiles` for a one-command demo.
4. Optional: split `Parameter/rsb` out of the monorepo into its own repo.
