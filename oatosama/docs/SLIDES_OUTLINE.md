# Slide outline (8–10 minutes, about 10 slides)

Each slide maps to a rubric criterion and points to a diagram, screenshot or file that already exists. Numbers come from `docs/PROJECT.md`; anything that needs a live model is **pending live run** until `npm run eval -- --live` has been run. Write the slide text in your own words. Talk track and clicks: [DEMO_SCRIPT.md](DEMO_SCRIPT.md).

| # | Slide | Rubric (marks) | Visual | Key points (from) |
| --- | --- | --- | --- | --- |
| 1 | Title + one-line pitch | Presentation (10) | `docs/screens/home.png` | "Play finds what you don't know, the tutor explains it from cited sources, the map keeps it." |
| 2 | Problem, users, why GenAI | Problem (5) | — (3 short bullets) | PROJECT.md §1: passive apps, no "why"; JLPT N3/N2 + AI-foundations students; personalised explanation, conversation, tools; facts kept outside the model |
| 3 | System architecture | Workflow (10) | `docs/diagrams/system-architecture.svg` | PROJECT.md §2.2: Play → store → AI Class → Knowledge Map loop; key server-side; offline fallback is labelled |
| 4 | Agent workflow (one message) | Workflow (10) | `docs/diagrams/agent-workflow.svg` | PROJECT.md §2.1: retrieval (follow-up, relevance, JLPT filters) → V3 prompt → /api/chat → tools (max 4 rounds) → citation check |
| 5 | Knowledge base | KB design and utilization (5) | table from knowledge-base.md §1 | 224 docs, 28 cited works, BM25 + bigrams; used 4 ways (auto-retrieval, search tool, notes, game rules); limits: lexical, not page-verified |
| 6 | Live demo | Functionality (10), Creativity (5) | app; backup `docs/screens/tutor-agent.png`, `play-ja.png`, `graph.png` | DEMO_SCRIPT "Live demo" steps 1–7 |
| 7 | Prompt V1 → V2 → V3 | Prompt engineering (5) | the three prompts side by side (PROJECT.md §4) | change tables; V1/V2/V3 pass-rate table from `eval/prompt-comparison-live.md`, or "pending live run" |
| 8 | Testing | Functionality (10) | results table (PROJECT.md §5.1) | 17 cases, 17/17 offline (not the LLM); bugs found and fixed (recall, follow-ups, circular notes); live results or pending |
| 9 | Ethics | required component | `docs/screens/tutor-agent.png` (label, chips, trace) | hallucination, bias, privacy, transparency, responsible use, reliability (PROJECT.md §6) |
| 10 | Limitations, future work, AI-use acknowledgement | Presentation (10) | — | PROJECT.md §8 and §9: built with Claude Code under team direction; runtime LLM via OpenRouter; sources |

Timing: slides 1–5 about 3 minutes, demo about 3.5 minutes, slides 7–10 about 3 minutes.
