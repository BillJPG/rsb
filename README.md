# RSB — Research Sandbox

An answer engine built to **measure** something rather than to ship: how much genuinely creative
output a reasoning model produces when it is pushed to link ideas across domains.

Every answer is split in two and labelled. Claims backed by a resolvable OpenAlex `work_id` are
marked **grounded**; cross-domain analogies are marked **ungrounded**, and never carry a citation
marker — not even a numerically valid one. **That split is enforced in the synthesis code, not
requested in a prompt**, because a prompt-level rule would not be reliably measurable and the
ungrounded half is the part under study. A live knowledge graph grows beside the conversation as
sources accumulate.

Screenshots of a real end-to-end run: [`docs/p4-smoke/`](docs/p4-smoke/).

> **Status: research prototype.** It runs end-to-end against local Ollama models and a real OpenAlex
> key. The evaluation harnesses (R1–R3) live in `scripts/` and `reports/`; `OPEN_QUESTIONS.md`
> tracks what is deliberately unfinished.

## Answer modes

- **John Stonk (Oracle)** delivers the assembled cross-domain frame.
- **Joe Sharp (Sparring Partner, default)** ends on a trailing question and does not resolve the
  analogy for you. The grounded/ungrounded split holds in BOTH modes — enforced in `synth.py`, not
  left to the prompt.

The current request path is the two-phase pull engine described under
[v2 pull engine (Phase 3b)](#v2-pull-engine-phase-3b) below; the grounded answer is streamed before
the slow extraction and bridge search ever run.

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

Push-on-insertion, graduation trigger, blinded eval harness, global graph view. Frontend (chat +
react-force-graph) is the next phase.

Lane-based routing (B3/B6) and frame-conditioned retrieval SHIPPED in Phase 3a/3b — but the latter
is reframed-query API retrieval (`router.reframe` → `retrieve.frame_candidates`), not the
`embedding.conditioning='frame'` column path; that table column stays unused (OPEN_QUESTIONS.md).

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

## v2 pull engine (Phase 3b)

**One engine, two entrypoints:** `app/turn.py`'s `run()` is now the ONLY orchestration path behind
both `/chat` (`pipeline.run_turn` delegates to it with `emit=None`) and `/chat/stream`
(`stream.stream_turn` runs it on a worker thread and drains an `emit` queue into SSE). The old
`gate → extract → retrieve → synthesize → kg_write` LangGraph pipeline (Phase 3a) is gone.

**Two-phase flow** — the grounded answer never waits on the slow 27b extractor or the bridge search:

```
gate ─┬─────────────────────────────────────────────────────────────► JOIN ─► bridge ─► kg_write ─► done
      └─ spawn extract (worker thread, off critical path) ─────────────┘        (Phase B, lanes B/C
                                                                                  or opt-in A)
           retrieve (+Fix-B B/C) ─► synthesize (Phase A, streamed) ─► grounded emitted
           └──────────────── Phase A: everything the user needs to start reading ────────────────┘
```

Phase A (gate → retrieve → synthesize → `grounded` SSE event) is fully emitted BEFORE the main
thread ever blocks on the extract future — first-token/grounded-complete latency is the grounded
pass alone, never the 27b extraction. The `extract` trace row is written from the MAIN thread at
join time using the WORKER's own measured latency (honest timing — never a join-wait span). A
failed/timed-out extraction degrades to `extraction=None` + an honest bridge_note; it never
fabricates a bridge and never touches the already-emitted grounded output.

**SSE event order (`/chat/stream`), §5 contract:**
`stage:gate` → `stage:gated` → `stage:retrieve` → `stage:retrieved` → `sources` →
`stage:synthesize` → `token`* → `grounded` → `stage:extract` → `stage:extracted` →
(`bridge` | `bridge_note`) → `termination` → `followups` → `done` (or `error` on any uncaught
exception). Grounded always precedes bridge — enforced by construction (the bridge phase runs
strictly after the `grounded` emit in `turn.run`) and confirmed on a live Lane-C smoke run
(`grounded` at t=8.4s, `bridge` at t=68.8s — see OPEN_QUESTIONS.md's §8 row).

**`grounded_json` new shape (frontend contract change):** the `message` table's `grounded_json`
column (and the `grounded`/`citations` keys in every JSON response) now store
`{"segments": [...], "citations": [...]}` instead of the Phase-3a flat list — `segments` carries
the `[n]`-cited prose, `citations` the resolved `{n, work_id, doi, title}` rows. Any frontend code
reading `message.grounded_json` as a bare array needs updating to read `.segments`.

**`POST /chat/regenerate`** — `{message_id, mode, user_id?}` → re-renders an existing assistant
turn in the OTHER mode from cached `trace_id` state (`turn.regenerate`, Task 7). Synthesis-only:
rebuilds `extraction` + the retrieval candidate set purely from the `extract`/`retrieve` trace
spans; `deps.retrieve`/`deps.extract` are NEVER called. 404s when the message/trace/cached stages
needed to rebuild the turn don't exist (e.g. a pre-Task-6 trace).

**Fix-B relevance gate** runs for lanes B and C only (`settings.fixb_enabled`); Lane A's retrieval
is never filtered — a deliberate scope cut (see OPEN_QUESTIONS.md), not an oversight.

**`llm.stream_chat` is Ollama-only this phase** — `pipeline.default_deps` only wires `Deps.stream`
when `provider == "ollama"`; a hosted provider's synthesis falls back to non-streaming `complete`
(still Phase A first, still before the bridge). Hosted token streaming lands when an API key is
available to test against (OPEN_QUESTIONS.md).

**§8 latency report:** `.venv/bin/python scripts/latency_report.py [--db PATH] [--enforce]` — joins
`message.trace_id`/`.lane` to `trace` stage spans, prints per-lane p50/p95 for first-token /
grounded-complete / bridge-complete against the spec's budget table (module docstring documents the
proxy formulas), and marks breaches. `--enforce` exits 1 on any p95 breach (report-only by default;
R4 regression wiring is a later task). Run it against the same DB the server writes to — after a
few real turns, not offline fixtures — to get numbers that mean anything.

## Frontend (Phase 4) — the v2 answer-engine UI

The M0 chat UI (`frontend/`, Vite+React+TS) is reworked to the v2 backend contract as a
Perplexity-pattern answer engine — same dark-glass design language (`theme.ts`, header / sessions
sidebar / center chat / right Graph+Sources panel), new **seven-zone `AnswerCard`**
(`frontend/src/AnswerCard.tsx`) for every assistant turn, live-streamed OR reloaded from
`/threads/{id}` alike:

1. **Stage line** — live stage label + spinner while streaming (`stage` SSE events); collapses to
   `answered · lane {A|B|C} · {schema_tag}` on completion, click to expand the full stage history
   (component state this phase — not trace-backed, see Open Questions).
2. **Sources row** — horizontal-scroll cards from the `sources` event (OpenAlex DOI cards +
   web/favicon-dot cards); a `far` chip marks frame-conditioned retrieval. Tap a card, or tap a
   `[n]` marker in the prose, to two-way highlight the matching side.
3. **Grounded answer** — token-streamed prose, replaced by validated `{segments, citations}` on the
   `grounded` event; an orphan `[n]` (not in `citations`) is dropped from display, never rendered;
   ungrounded/analogy/web items render below with an honest "unproven"/"unverified" label and never
   carry a `[n]` marker, even a numerically valid one.
4. **Bridge block** — tinted card (never red), header `analogy · unverified` + far-domain chip +
   systematicity meter, when a cross-domain bridge is present; **B10 feedback**: independent
   `Surprising?` / `Useful?` toggles + dismiss, each firing `POST /feedback` with the bridge's
   `pair_hash` and a lane-derived `surfaced_in` (`laneC`/`laneB`/`laneA_optin`) — live on a
   freshly-streamed card AND on a reloaded one (`bridge_json` round-trips through `/threads/{id}`).
   Lane A default (no opt-in yet) shows a "view a cross-domain angle?" affordance here instead.
   **F3 ruling:** a second tap on an *already-selected* `[n]` citation marker opens that citation in
   the provenance panel (first tap only highlights).
5. **Termination** — Joe Sharp ends on an emphasized tappable trailing question ("he hands you the
   leap"); John Stonk has no separate termination block (the assembled frame is the last grounded
   segment). Suppressed for the Lane-A default case even in Joe mode (the trailing question still
   surfaces, just as the primary follow-up, not the emphasized block).
6. **Follow-ups** — up to 3 chips, Joe's trailing question first and visually primary.
7. **Footer** — copy-answer (clipboard) and **Regenerate as {other persona}**, calling
   `POST /chat/regenerate {message_id, mode}`. Live on a fresh turn AND on a reloaded card — a
   reloaded row's `message_id`/`trace_id` come straight off `/threads/{id}` (Task 6: the SELECT
   passes through `id`/`trace_id`, not just the JSON blob columns).

Also: clarify chips (operator/goal, tappable, resubmit the same query), a data-driven graph legend
(domains actually present in the payload, never hardcoded), and a provenance panel (`Provenance.tsx`,
right panel "Sources" tab or via a graph node click) — full title/DOI/cited-by-segments/show-in-graph
for any citation, degrading to a title-only entry rather than a dead chip when metadata is thin.

**Run:**
```bash
cd rsb/frontend
npm install
npm run dev            # vite dev server; proxies /chat,/graph,/threads,/providers,/health,/feedback
                        # to the backend port set in vite.config.ts (default :8091) — start the
                        # backend on THAT port, or edit the proxy, not the other way round
npm run build           # tsc -b (strict) && vite build
npx vitest run           # 54 tests (api.test.ts, AnswerCard.test.tsx, interactions.test.tsx,
                          # Provenance.test.tsx, reload.test.tsx) — jsdom + @testing-library/react
```

**Live-verified 2026-07-04** (real Ollama qwen3.5:9b/27b + real OpenAlex key, headless-chromium
smoke driving the actual dev-server UI): one Lane-A and one Lane-C query end-to-end, mid-stream
tokens visible, all seven Lane-C zones rendered with a real bridge + working B10 taps (confirmed a
`bridge_feedback` row lands via direct SQL check), and a `?t=<thread_id>` reload showing the
persisted bridge with live taps and a live regenerate button. Screenshots: `docs/p4-smoke/`.
