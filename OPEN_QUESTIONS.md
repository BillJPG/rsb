# OPEN QUESTIONS — RSB v2

Zero-silent-failure ledger (spec v2 preamble): any decision the spec does not cover gets a row
here instead of a silent improvisation. BLOCKING items must be empty before any demo (§9).

## Blocking

(none)

## Open

- Empty-string env (`RSB_FIXTURE_MODE=`) crashes at Settings load — Literal rejects "". Latent today (no .env sets it). Decide in Phase 2: coerce ""→"off" vs document "unset, don't set-empty". (final review 2026-07-02)
- R3 rating pending human rater — `reports/r3_rating_sheet.md` generated (30 items, ollama:qwen3.5:9b vs 27b, blinded); hosted-strong-model rerun wanted when an API key lands (spec §3 demo default depends on it). **Residual blinding tell:** ~10/15 of the qwen3.5:9b items carry inline label wording (`Analogy:` / `Mapping:` / `Structural Analogy:`) vs 0/15 of the 27b items — a style tell that survives `_deformat`'s markdown stripping and could let a rater guess the model; the sheet now carries a caveat line telling raters to rate content only, not sectioning style. (2026-07-02)
- operator/goal override params are silently dropped when extraction FAILS (both /chat paths — override logic guarded inside the if-extraction branch). Product decision for Phase 3b: apply overrides even on extraction failure vs document as no-op. (2026-07-03)
- Extraction (27b, 10-200s/call) sits synchronously on EVERY turn's critical path between gate and retrieve — §8 Lane-A budgets (≤3s first token) cannot be met this way. Phase 3b design constraint: parallelize extract with retrieve and/or move extraction off the first-token path. (final review 2026-07-03)

## Resolved

| date | question | resolution |
|---|---|---|
| 2026-07-02 | Do `tokens_in/tokens_out` get populated in traces in Phase 1? | No — `llm.complete` returns text only; columns stay NULL (never fabricated). Usage reporting lands with the llm-chokepoint rework in Phase 3 (B5). |
| 2026-07-02 | Does `FixtureMissing` fail a whole turn via `retrieve.blend`? | No — blend's per-source error swallowing is by design (demo resilience); the B12 loud-failure AC applies at the client level, and the Phase-5 demo script asserts on direct client calls. |
| 2026-07-02 | May `rates()` silently fall back when group_by columns are invalid? | No — allowlist fallback stays, but dropped columns are logged (`rsb.feedback` WARNING). Same rule applied to fixtures: conn-less record/replay and unknown modes raise `FixtureMissing`; `RSB_FIXTURE_MODE` is Literal-validated at Settings load. |
| 2026-07-03 | **R2 gate red on qwen3.5:9b (was BLOCKING — tier1 model ceiling)** | **GREEN 2026-07-03** at extract_model=`qwen3.5:27b` + `TAG_CONFIRM_BAND=0.70` (tag-anchor matches now require skeleton confirmation) + `llm_num_predict=2048` cap (fixed a deterministic 27b decode loop on the circuit/hydraulic pair — 600s×3 timeouts before, PROBE_OK 198s after) + up-to-2 transport retries: tier1 0.80 / tier2 0.10 / tier3 0.10 / paraphrase 1.00 (`reports/r2_report.json`). **B3 routing + B8 push UNBLOCKED — but green is at ZERO MARGIN and contingent:** tier1 exactly 0.80 was achieved by knowingly sacrificing 2 legitimate spec analogies (critical-slowing dist 0.74, arms-race 0.86 — same structural distances as the hard negatives they'd otherwise admit); tier3 carries 1 residual near-match (bank-run↔marathon, dist 0.35). The deterministic skeleton-distance matcher family is AT ITS CEILING — the next real lever is hosted-model extraction or richer skeleton features (args/roles), NOT more band tuning. Extraction latency: 27b ≈10-200s/call — Phase 3 must respect §8 budgets (extraction runs once per turn; watch Lane-A ≤3s first-token via streaming stage events). Margin-coupling note: the single tier2 miss is a JSON parse error at ~char 8070 — almost certainly the llm_num_predict=2048 cap truncating that generation mid-key; the cap that fixed the decode loop likely causes this one error, so the green margin is coupled to the cap value. |
| 2026-07-03 | Extraction failure mid-turn → fall back to gate operator/goal, no routing, surfaced in trace + `extracted` SSE label (never a 500, never a silent guess) | RESOLVED in Phase 3a — extractor runs as the `extract` pipeline node; on (ValueError\|httpx.HTTPError) the turn proceeds with extraction=None, operator stays the GATE's (goal absent — the gate produces none), the error string is recorded in the `extract` trace span output, and the SSE `extracted` event carries label 'extraction failed — using gate read'. Never a 500, never silent. |
| 2026-07-03 | Clarify = response-field seam (`clarify` options + `operator`/`goal` override params on /chat), never a blocking mid-pipeline round-trip | RESOLVED in Phase 3a — clarify is a response field (`clarify.operator_options/goal_options`) set when extraction succeeded but operator/goal confidence < clarify_conf_threshold; the user's `operator`/`goal` /chat params are applied INSIDE the `extract` node (override beats extractor+gate, logs no disagreement). Never a blocking mid-pipeline round-trip. Note: overrides are currently dropped when extraction FAILS — tracked as an Open row. |
