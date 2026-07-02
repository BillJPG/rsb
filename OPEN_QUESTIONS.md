# OPEN QUESTIONS — RSB v2

Zero-silent-failure ledger (spec v2 preamble): any decision the spec does not cover gets a row
here instead of a silent improvisation. BLOCKING items must be empty before any demo (§9).

## Blocking

- **R2 gate red** at schema_lib_version 1 / SAME_BAND 0.35 / model ollama:qwen3.5:9b (final run 2026-07-02, `reports/r2_report.json`): tier1 pass_rate 0.50 (min 0.80), tier2 false_match_rate 0.30 (max 0.10), tier3 false_match_rate 0.10 (max 0.10), paraphrase agreement 0.90 (min 0.90). **Routing (B3) and push (B8) merges blocked per spec B1 AC.** Substance after three tuning rounds: the two originally-failing tiers were fixed — paraphrase tag-stability (0.30 → 0.90, canonical `tipping-point`) and tier2 surface-vocabulary false matches (real rate 0.00) — and tier3 real rate is 0.00; the committed run's tier2 0.30 / tier3 0.10 are ENTIRELY `"timed out"` items (5 warm calls > llm_timeout 120s in a degraded multi-model-resident machine state — counted against the gate by design, per R2 semantics). **The genuine blocker is tier1** (real ≈ 0.60): the 9b extractor cannot reliably discriminate adjacent archetypes — cascade vs diffusion (`epidemic`/`idea`, which resisted even an explicit ignore-surface-verbs instruction), bullwhip vs oscillation (`supply-chain`/`shower`) — and sharpening the equilibrium/oscillation boundaries for tier2 destabilised two previously-passing pairs (equilibrium↔tipping-point on `depression`/`ecosystem`, equilibrium↔bottleneck on `circuit`/`hydraulic`). No single prompt configuration got all four tiers green at once (Round 1 reached tier1 0.80 but paraphrase 0.70; fixing paraphrase cost tier1). Options: stronger extraction model (needs a hosted key, or qwen3.5:27b), schema library v2, or distance/representation rework. Thresholds NOT softened to pass. (recorded 2026-07-02)

## Open

- Empty-string env (`RSB_FIXTURE_MODE=`) crashes at Settings load — Literal rejects "". Latent today (no .env sets it). Decide in Phase 2: coerce ""→"off" vs document "unset, don't set-empty". (final review 2026-07-02)
- R3 rating pending human rater — `reports/r3_rating_sheet.md` generated (30 items, ollama:qwen3.5:9b vs 27b, blinded); hosted-strong-model rerun wanted when an API key lands (spec §3 demo default depends on it). **Residual blinding tell:** ~10/15 of the qwen3.5:9b items carry inline label wording (`Analogy:` / `Mapping:` / `Structural Analogy:`) vs 0/15 of the 27b items — a style tell that survives `_deformat`'s markdown stripping and could let a rater guess the model; the sheet now carries a caveat line telling raters to rate content only, not sectioning style. (2026-07-02)

## Resolved

| date | question | resolution |
|---|---|---|
| 2026-07-02 | Do `tokens_in/tokens_out` get populated in traces in Phase 1? | No — `llm.complete` returns text only; columns stay NULL (never fabricated). Usage reporting lands with the llm-chokepoint rework in Phase 3 (B5). |
| 2026-07-02 | Does `FixtureMissing` fail a whole turn via `retrieve.blend`? | No — blend's per-source error swallowing is by design (demo resilience); the B12 loud-failure AC applies at the client level, and the Phase-5 demo script asserts on direct client calls. |
| 2026-07-02 | May `rates()` silently fall back when group_by columns are invalid? | No — allowlist fallback stays, but dropped columns are logged (`rsb.feedback` WARNING). Same rule applied to fixtures: conn-less record/replay and unknown modes raise `FixtureMissing`; `RSB_FIXTURE_MODE` is Literal-validated at Settings load. |
