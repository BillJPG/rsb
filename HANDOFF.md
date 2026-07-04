# RSB — Handoff (2026-07-04, post-Phase-4)

A research thinking-partner: questions are captured into a personal knowledge graph, and the system
extends the user's thinking surface with **cross-domain structural analogies** — grounded where it can
be, honestly labeled where it can't. Standalone app under `Parameter/rsb/` (recycles Bigbrain patterns,
NOT wired to it). `rsb` is still a placeholder name.

**Spec (single source of truth):** [`../RSB_full_system_build_spec_v2.md`](../RSB_full_system_build_spec_v2.md)
(supersedes the M0 brief). Zero-silent-failure is the governing invariant: *log-and-surface, never guess* —
it has overridden plan/implementation code multiple times in review; treat it as law.

## Status snapshot

| Phase | Scope | State |
|---|---|---|
| 1 Foundations | B10 feedback store, B11 tracing, B12 fixture record/replay, `user_id` everywhere | ✅ closed |
| 2 Extractor core | B2 closed predicate vocab + schema library, B1 extractor, R2 three-tier CI gate, R3 harness | ✅ closed — **R2 gate GREEN on qwen3.5:27b at ZERO margin** (see caveats) |
| 3a Pipeline spine | B6 lanes, extractor-in-loop + operator precedence + clarify seam, B7 KG schema fields | ✅ closed |
| 3b Pull engine | B3 router, B4 retrieval v2, B5 two-pass synthesis + citations + validator, regenerate, §8 latency report | ✅ closed — two-phase design LIVE-confirmed (grounded 8.4s ≪ bridge 68.8s) |
| 4 Frontend | Seven-zone answer engine (F1–F5), B10 taps on every bridge render, persistence, provenance | ✅ closed — live smoke all green, screenshots in `docs/p4-smoke/` |
| 5 Eval + push | R1 3-arm blinded eval, B8 push, B9 graduation, F6 push UI, F7 Sigma global, R4 + §9 checklist | ⬜ NOT started |

Git: everything through Phase 3b is **merged to `master`** (fast-forward to `255ca065`); Phase 4 lives on
branch **`rsb-phase4`** (`255ca065..8323af1d`, unmerged at handoff time). Suites: backend **147 passed /
1 deselected** (the deselected test = live R2 gate, `pytest -m r2`), frontend **vitest 54/54** + strict
build clean.

Process artifacts: SDD progress ledger `/home/bill3oys/Work/.superpowers/sdd/progress.md` (per-task
review outcomes, fix rounds, deferred minors); plans in `docs/superpowers/plans/2026-07-0{2,3,4}-rsb-v2-*.md`;
open decisions in [`OPEN_QUESTIONS.md`](OPEN_QUESTIONS.md) (Blocking is empty; Open rows are real).

## Architecture (two-phase turn — the §8 fix)

```
POST /chat, /chat/stream  →  app/turn.py::run (ONE engine; stream.py = SSE adapter, pipeline.py = thin Deps/run_turn shim)
  gate        app/gate.py       lane A|B|C + operator + query_id; confidence < 0.6 → Lane B (fail-safe)
  ├─ spawn EXTRACT worker thread (27b, own sqlite conn)      app/extractor.py + schemalib/structure
  ├─ PHASE A (fast): retrieve (blend base) → Fix-B (lanes B/C) → grounded prose STREAMS with [n] citations
  │     app/retrieve.py, app/fixb.py, app/synth.py::grounded pass, app/validator.py (integrity + log)
  └─ PHASE B (slow): join extract → route near/far → reframe (parallel) → frame retrieve → systematicity
        → bridge pass (map-back, pair_hash, Joe/John terminations) → kg_write (schema fields on topic)
        app/router.py, app/synth.py::bridge_pass, app/kg.py
POST /chat/regenerate      synthesis-only re-run from trace-cached state (no re-retrieval/extraction)
POST /feedback             B10 taps (pair_hash, surfaced_in laneC|laneB|laneA_optin)
GET  /trace/{id}, /admin/latency, /graph, /threads[/{tid}]
```

Frontend (`frontend/`, Vite+React+TS strict + vitest): `AnswerCard.tsx` renders the seven F2 zones with
**renderer-enforced citation integrity** (orphan `[n]` dropped, ungrounded/bridge text never shows markers,
bridge labeled `analogy · unverified`, never red); `Provenance.tsx`; data-driven graph legend; thread reload
through ONE parser (`api.ts::parseGroundedJson`, tolerates pre-v2 rows).

## Run it

```bash
# backend (vite proxy expects :8091; :8080 belongs to Bigbrain — do not take it)
cd Parameter/rsb && .venv/bin/uvicorn app.main:app --port 8091
# frontend
cd Parameter/rsb/frontend && npm run dev     # → http://localhost:5173
# tests
cd Parameter/rsb && .venv/bin/python -m pytest          # offline suite (fast)
cd Parameter/rsb/frontend && npx vitest run && npm run build
# gates / tools (live LLM — slow, minutes)
.venv/bin/python scripts/r2_suite.py                    # R2 extractor gate (exit 1 = B3/B8 merges blocked)
.venv/bin/python scripts/latency_report.py [--enforce]  # §8 budgets from traces
.venv/bin/python scripts/r3_ceiling.py generate|score   # model-ceiling blinded items
```

Env (`rsb/.env`): `OPENALEX_API_KEY` set; **no hosted LLM key** (anthropic/openai/google empty — see
"needs the human"). Models via Ollama: `qwen3.5:9b` (gate/chat default), `qwen3.5:27b` (extraction,
`settings.extract_model`). `RSB_FIXTURE_MODE=record|replay` for demo-day network insulation.

## Key results & caveats (read before touching the extractor/matcher)

- **R2 gate is green AT ZERO MARGIN** (tier1 0.80 / tier2 0.10 / tier3 0.10 / para 1.00 on 27b):
  tier1 exactly at bar because `TAG_CONFIRM_BAND=0.70` knowingly sacrifices 2 legitimate spec analogies
  (critical-slowing 0.74, arms-race 0.86) to cut hard negatives at the same distances; tier3 carries 1
  accepted residual (bank-run↔marathon). The deterministic skeleton-distance matcher family is **at its
  ceiling** — next lever is hosted-model extraction or richer skeleton features, NOT more band tuning.
  Full caveats in OPEN_QUESTIONS R2-green row (incl. the num_predict-truncation coupling).
- **`llm_num_predict=2048` cap is load-bearing**: it fixed a deterministic 27b decode loop (circuit/hydraulic
  prompt ran >600s×3 without it). Ollama-native path also forces `think:false` (qwen reasoning dump gotcha).
- **Latency debts (§8, measured, recorded):** Lane-A first-token 4.86s > 3s (gate classify alone ~3.5s on
  9b); Lane-C bridge-complete 68.8s > 35s and > 60s hard timeout (bridge phase = 4 sequential LLM calls
  incl. a SECOND 27b extraction for systematicity). Grounded answer is never blocked by this (two-phase).
- OpenAlex queries are `?`-sanitized (`openalex.py`) — OpenAlex 400s on `?` and "why …?" is the Lane-C shape.
- Concurrency: per-thread sqlite conns everywhere; `check_same_thread=False` + SSE adapter joins its worker
  before the request conn closes (disconnect-safe). Extract worker uses `deps.thread_conn()`, never the main conn.

## What remains

1. **Phase 5 (the last planned phase):** R1 3-arm blinded eval (full-system vs plain-LLM vs raw-cosine —
   same generation model across arms, ≥30 queries, ≥3 raters, Krippendorff's α), B8 push-on-insertion
   (dedup `pair_hash` + 30-day cooldown + ≤1/insertion ≤3/session caps), B9 graduation predicate + admin
   endpoint (N≈30 nodes, K≈5 schemas, X≈50% surprise-useful from `feedback.rates`), F6 push surface,
   F7 Sigma.js global view (last), R4 one-command regression + §8 enforcement + the §9 demo checklist
   (incl. full demo script green in `RSB_FIXTURE_MODE=replay` with network disabled).
2. **Needs the human:**
   - **R3 rating** — 30 blinded items ready (`reports/r3_rating_sheet.md`, fill `r3_ratings_skeleton.json`,
     then `scripts/r3_ceiling.py score --ratings … --strong ollama:qwen3.5:27b`). Do NOT open `r3_key.json` first.
     Caveat in the sheet: ~10/15 of one model's items carry inline label wording — rate content, not style.
   - **Hosted LLM key** (optional but §3 wants a strong hosted model as demo default): would likely clear the
     R2 zero-margin + Lane-C latency debts in one move; rerun `r2_suite.py --provider … --model …` after.
   - Merge decision for `rsb-phase4` → master; a real product name to replace "rsb".
3. **Known deferrals** — all recorded with owners in OPEN_QUESTIONS Open rows (reload asymmetries
   [extraction/sources/analogy_opt_in not replayed], empty-string `RSB_FIXTURE_MODE`, feedback toggles
   bi-state, hard-timeout watchdog, embeddings.conditioning column still unused).

## Gotchas for the next session

- Test cmd is always `cd Parameter/rsb && .venv/bin/python -m pytest` (venv-local; addopts exclude the live
  `r2` marker). Frontend tests need no server (mocked fetch).
- The monorepo `master` is checked out in the `/home/bill3oys/Work-evo` worktree — merges to master happen
  THERE (`git merge --ff-only <branch>` after checking it's clean), not in the main checkout.
- `git add` by explicit file list, never `-A` (an agent once swept 136MB of unrelated untracked files into
  a commit; recovered, lesson stands).
- Live LLM runs (r2_suite, r3 generate, smoke) take minutes on 27b — run with `nohup … &` and poll; a cold
  27b load can exceed 120s, warm both models with a throwaway call first (scripts already do).
- The SDD ledger + OPEN_QUESTIONS are the recovery map; trust them + `git log` over memory after compaction.
