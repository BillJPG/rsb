# OPEN QUESTIONS — RSB v2

Zero-silent-failure ledger (spec v2 preamble): any decision the spec does not cover gets a row
here instead of a silent improvisation. BLOCKING items must be empty before any demo (§9).

## Blocking

(none)

## Open

(none)

## Resolved

| date | question | resolution |
|---|---|---|
| 2026-07-02 | Do `tokens_in/tokens_out` get populated in traces in Phase 1? | No — `llm.complete` returns text only; columns stay NULL (never fabricated). Usage reporting lands with the llm-chokepoint rework in Phase 3 (B5). |
| 2026-07-02 | Does `FixtureMissing` fail a whole turn via `retrieve.blend`? | No — blend's per-source error swallowing is by design (demo resilience); the B12 loud-failure AC applies at the client level, and the Phase-5 demo script asserts on direct client calls. |
| 2026-07-02 | May `rates()` silently fall back when group_by columns are invalid? | No — allowlist fallback stays, but dropped columns are logged (`rsb.feedback` WARNING). Same rule applied to fixtures: conn-less record/replay and unknown modes raise `FixtureMissing`; `RSB_FIXTURE_MODE` is Literal-validated at Settings load. |
