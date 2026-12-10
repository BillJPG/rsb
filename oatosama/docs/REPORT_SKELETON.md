# Report skeleton (6 pages maximum)

Page budget for the written report. Source material is in [PROJECT.md](PROJECT.md) (long on purpose): cut it hard, write in your own words, and keep every number traceable to a file. Mark anything needing a live model as **pending live run** unless `npm run eval -- --live` was run.

| Section | Budget | Content | Figures / tables | Source |
| --- | --- | --- | --- | --- |
| 1. Problem definition | 0.5 page | problem, target users, why GenAI (and why not GenAI alone) | — | PROJECT.md §1 |
| 2. Workflow and architecture | 1 page | system loop; one agent turn step by step; tools; offline fallback | `diagrams/system-architecture.svg`, `diagrams/agent-workflow.svg` | PROJECT.md §2 |
| 3. Knowledge base | 1 page | sources and counts (224 docs, 28 works), why chosen, retrieval path (BM25, relevance / level / follow-up filters, AI-written notes excluded), limitations | KB table | knowledge-base.md §1–4, §6 |
| 4. Prompt engineering | 1.25 pages | V1, V2, V3 text (V3 abbreviated), what each change fixed, measured V1/V2/V3 pass rates or "pending live run" | change tables; pass-rate table | PROJECT.md §4; `eval/prompt-comparison-live.md` |
| 5. Testing | 1 page | method (real agent loop, offline planner vs live), ≥3 cases in detail (suggest C01 grounding, C06 abstain, C13/C15 recall + follow-up, C08 harmful), bugs found | results table (shortened) | PROJECT.md §5; `eval/results-offline.md` |
| 6. Ethics | 0.75 page | hallucination, bias, privacy, transparency, responsible use, reliability, each with its limit | screenshot `screens/tutor-agent.png` (optional) | PROJECT.md §6 |
| 7. Limitations, acknowledgements | 0.5 page | top limitations; AI-generated content and sources acknowledged | — | PROJECT.md §8, §9 |

Total: 6 pages. Put the full case table and prompts in an appendix only if the course allows appendices beyond the page limit.
