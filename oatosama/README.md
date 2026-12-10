# Oatosama

A proof-of-concept gamified learning web app with two courses:

- **日本語 Japanese**: JLPT **N3**, then **N2**. You pick the level.
- **Foundations of AI**: search, probability, ML, neural networks, RL and agents.

There are three modes, and each feeds the next:

| Mode | What you do |
| --- | --- |
| **Play** | A card roguelite. You cast a card by **saying** or **typing** it. |
| **AI Class** | An AI tutor (Oato-sensei) teaches from your weak cards. It runs on an OpenRouter LLM, and an Anam video avatar can be added. |
| **Knowledge Map** | An Obsidian-like graph of cards, notes, videos and mind maps that grows as you learn. |

The learning loop is: Play to find what you don't know, AI Class to fix it, and Knowledge Map to keep it.

![Home](docs/screens/home.png)

## The rule that makes knowledge decide outcomes

In most quiz games, knowledge only gates progress. Here it is the combat maths:

1. **Every card has tags for what it actually does.** For example, 〜らしい is `hearsay`, 〜ようだ is `conjecture`, Dropout is `regularization` and A* is `informed-search`.
2. **Every enemy has `weakTo` and `resist` tags that are true in the domain.** Each one comes with a cited rule.
   - The shrine-elder Komainu is weak to sonkeigo and kenjougo, and resists casual forms.
   - The Gossiping Bakeneko is weak to hearsay and resists conjecture.
   - The Overfit Slime is weak to regularisation and resists added capacity.
3. **Damage is calculated like this:**
   - ×2 against a weakness, ×0.5 against a resistance. Guards follow the same rule: a guard that speaks to the enemy's weakness gives ×2 block.
   - ×1.5 if the card answers the enemy's current demand. That also halves its next action.
   - ×1.25 for a quick cast (under 4 s).
   - +3 for combos: a JA vocab card followed by a grammar card makes a "sentence", and AI combo cards form a chain.
4. **Cards are sealed spells.** A card face shows only what the spell does (its meaning, with the answer blanked). It shows no name and no tags. To cast it you complete its incantation. For JA, that is the card's example sentence with the pattern or word blanked out, which you complete by voice or keyboard. For AI, you name the technique. A wrong answer fizzles the card: the energy is spent and the spell it needed is shown. Choosing the right card only pays off if you can also produce it.
5. **Weaknesses are hidden ("?") until you hit them.** You have to work out which grammar function or which ML fix counters the enemy. A tag is printed on a card only after it has lit against the enemy. After each hit, a one-line strip shows the ruling; tap it for the rule and its source.
6. **Balance is checked by simulation.** `npx tsx scripts/sim.ts` plays 300 seeded runs per course and level, with every cast correct and no quick-cast bonus. The only difference between the two policies is which card gets played. Current results: random play wins 25% (N3), 6% (N2) and 20% (AI). Play informed by the domain rules wins 86%, 88% and 86%. `src/game/__tests__/balance.test.ts` fails if a retune closes that gap. The knobs are in `src/content/tune.ts`.

## Features by mode

### Play (`/play/ja`, `/play/ai`)

- **Run structure:** 3 floors with 5 fights, and a boss on floor 3. Hand size is 5, energy is 3 and you have 60 HP.
- **Rewards:** after each win you pick a card. Picks are weighted toward cards you failed, weak cards, and cards that counter the next enemy.
- **Casting:** you can type or speak. Speech uses the Web Speech API with `ja-JP` or `en-US`. Typing accepts kana and kanji, converts katakana to hiragana, and tolerates one typo in longer answers.
- **Hint and progress:** the Hint key (H) makes a card that answers the enemy's demand glow without naming the tag, and shows the first sound of the incantation while casting. Every cast updates per-card stats.
- **Run end:** you get XP, and every spell landed at least twice unlocks a Knowledge Map node. On Home, the AI Class button opens the tutor with the spells that misfired in your last run (`/tutor/<course>?focus=…`).
- **Controls:** keyboard shortcuts (1–5, Enter, E, H, Esc), mouse and touch. `prefers-reduced-motion` is respected.
- **Decks:**
  - *Kotodama Night Market* (JA): 67 cards (46 N3 and 21 N2), with 12 yokai and 2 bosses.
  - *Gradient Depths* (AI): 50 cards, with 12 monsters and the boss The Black Box.

### Tutorial (first visit to `/play/ja` or `/play/ai`)

- **Learn in the scene:** a real practice fight with Oato-sensei coaching in a dialog box. Each step spotlights one thing (HP bars, intent, a card, the cast bar, energy, End turn, Hint, rewards) and waits for that one action; other actions are locked, and **Skip tutorial** (or Esc) is always there.
- **Fixed and deterministic:** `src/game/tutorial.ts` builds the fight from real deck cards with a fixed hand and no shuffle. JA: Paper Training Dummy 練習かかし (weak to obligation): べきだ, a 場合は guard, End turn, then 値段 + のに for the sentence combo, then べきだ again. AI: Toy Dataset Slime (weak to regularization): dropout, an early-stopping guard (×2 block), End turn, Hint (H), then weight decay.
- **Gentle rules:** only the first cast shows the full answer; later casts get the first sound. A wrong cast fizzles as usual, but the energy is refunded so you can retry.
- **Records:** +20 XP the first time only. Tutorial casts are not written to card stats, runs or the Knowledge Map. `tutorialDone` per course is stored (store version 1; the migration marks a course done if you already played a run in it). After that the Play screen shows **How to play** to replay it.
- **Coach tips:** AI Class and the Knowledge Map show 3 short tips on the first visit; the **?** button replays them.

![Tutorial](docs/screens/tutorial-ja.png)

### AI Class (`/tutor/ja`, `/tutor/ai`)

- **Personalised prompt:** the system prompt is built from your course, JLPT level, weak cards (with their rule text) and recent runs.
- **Teaching style:** the tutor is Socratic and keeps turns short. For Japanese it gives Japanese examples with English explanations and asks you to write sentences.
- **Avatar and voice:** the drawn avatar talks, blinks and listens. You can speak to it with the mic and it replies with speech synthesis.
- **Rapid Fire:** a 60-second review round over your weak cards. When the round ends (or you quit after answering at least one card) the tutor gives feedback on each card you missed.
- **Save lesson to Knowledge Map:** the LLM summarises the lesson into a note with `[[Card Name]]` wikilinks, marked "Written by Oato-sensei (AI)".
- **Tool-using RAG agent (prompt V3, default):** each learner message is first matched against the knowledge base (`src/kb`), and the top hits go into the prompt as a labelled Sources block. The model may then call 5 tools that run in the browser: `search_knowledge_base`, `get_learner_profile`, `make_practice_round` (starts Rapid Fire), `add_to_focus_deck` (up to 5 cards shuffled into the next Play run's starting deck) and `save_note_to_map`. It gets at most 4 tool rounds (`src/agent/loop.ts`). Answers cite `[S1]`…; any citation that does not match a retrieved source is removed in code. When the sources don't cover a claim, the tutor says "I'm not sure — that's not in my notes". Short follow-ups ("Why?") are searched together with the previous question, and notes the tutor saved are labelled AI-written and never auto-retrieved.
- **Transparency:** every answer is labelled "AI-generated — check sources". It shows source chips (click one for the snippet, the rule and its book or paper) and a collapsible **How I answered** trace (retrieval → tool calls → answer).
- **Prompt versions:** the **Prompt V1 / V2 / V3** switch in the header (for demos) swaps in the initial, refined or final prompt (`src/agent/prompts.ts`, `PROMPT_HISTORY`). V1 and V2 run as they originally did, with no tools or retrieval.
- **Offline demo:** with no API key (or in the static preview), V3 turns go to a deterministic planner (`src/agent/offlinePlanner.ts`). It picks a tool with simple intent rules, runs the real tool, and builds the answer only from retrieved hits. Answers are marked `[offline demo]`. Other turns get canned `[offline demo]` lines.
- **Evaluation:** `npm run eval` runs 17 test cases (`eval/cases.json`: grounding, personalisation, tools, abstain, prompt injection, harmful request, JLPT level, paraphrase recall, multi-turn follow-ups) through the real agent loop and writes `eval/results-offline.md` (currently 17/17 offline). The same cases run in vitest (`src/agent/__tests__/eval.test.ts`). `npm run eval -- --live` runs them against OpenRouter once `OPENROUTER_API_KEY` is set and writes `eval/results-live.md`, plus every case under V1, V2 and V3 with the same automatic checks and a pass-rate table in `eval/prompt-comparison-live.md`. Live results: pending live run.
- **Privacy:** the model never receives your player name unless you set one yourself (the default "Learner" is not sent). `get_learner_profile` shares only learning data: level, weak cards with accuracy, recent runs and focus. Progress stays in `localStorage`, and the API key stays on the server.

### Knowledge Map (`/graph`)

- **The graph:** a force-directed graph. Colour shows the node kind, the ring shows the course and node size shows its degree.
- **Unlocked cards:** each card links to its course hub and to related cards that share a tag.
- **Editing:**
  - Notes are written in markdown with `[[wikilinks]]`.
  - Clicking a link to a missing node creates it.
  - Video nodes embed YouTube or Vimeo. The embed uses youtube-nocookie and is sandboxed.
- **Mind maps:** there is an outline editor, and "Generate with AI" turns a node into a mind map.
- **Navigation:** search with focus, filters by course and kind, and a "Load demo map" button.

### Sound

- **Everything is synthesized at runtime** with the Web Audio API (`src/audio/`): pulse, triangle and noise voices with envelopes and pitch slides, in an 8-bit style. There are no audio files and no third-party sound assets; all effects and music are original.
- **Effects** follow what happens: card select, cast, fizzle, normal / ×2 weakness / resisted hits, quick casts, guards, enemy attacks, defeats, rewards, a short victory fanfare, sentence combos, Rapid Fire answers, tutor messages and new Knowledge Map nodes.
- **Music:** two short looping tracks composed in code with a step sequencer: "Lantern Night Market" (Japanese world, pentatonic) and "Gradient Depths" (AI world, arpeggios). Music plays only on the Play page, quieter and slower on the start screen. It fades on route changes, pauses with the game or when the tab is hidden, and is ducked while the tutor speaks or the mic listens.
- **Controls:** the speaker button in the top bar opens Music and SFX sliders; **M** toggles mute (ignored while typing). Settings are saved with your progress. Audio starts only after your first click or key press, as browsers require.

## Project documentation

Written for the course project (Generative AI and Applications, Option A). They map the app to the rubric and are raw material for the report and slides.

| Document | Contents |
| --- | --- |
| [docs/PROJECT.md](docs/PROJECT.md) | Rubric map; problem definition; workflow and architecture (Mermaid); knowledge base summary; prompts V1/V2/V3 with exact text and the change log; testing; ethics; creativity; limitations; acknowledgements and AI use |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | 8-10 minute demo with timings per rubric criterion, exact inputs (V1 to V3 toggle, test cases, injection test) and likely Q&A |
| [docs/knowledge-base.md](docs/knowledge-base.md) | What is in the knowledge base, sources, retrieval method, retrieval tests, limitations |
| [docs/diagrams/agent-workflow.svg](docs/diagrams/agent-workflow.svg), [docs/diagrams/system-architecture.svg](docs/diagrams/system-architecture.svg) | Standalone diagrams for slides |
| [eval/results-offline.md](eval/results-offline.md), [eval/prompt-comparison-live.md](eval/prompt-comparison-live.md) | Generated by `npm run eval` |

Anything that needs a live LLM run and has not been run is marked "pending live run" in these files.

## Setup

```bash
npm install
cp .env.example .env
# edit .env:
#   OPENROUTER_API_KEY=sk-or-...        (server-side only, never sent to the browser)
#   OPENROUTER_MODEL=openai/gpt-4o-mini (any OpenRouter model id)
npm run dev          # http://localhost:5173  (Vite + the api/ functions on one port)
```

Without `OPENROUTER_API_KEY`, everything still runs in offline demo mode.

Other scripts:

| Command | What it does |
| --- | --- |
| `npm test` | Runs vitest: engine, tutorial script, matcher, prompt builder, graph model, knowledge base and agent. |
| `npm run eval` | Runs the tutor evaluation cases offline (add `-- --live` for OpenRouter). See [Project documentation](#project-documentation). |
| `npm run build:preview` | Static build with no server (`dist-preview/`); the tutor runs in offline demo mode. |
| `npm run typecheck` | Runs `tsc -b`. |
| `npm run build` | Type-checks, then builds with Vite into `dist/`. |
| `npm start` | Production server: serves `dist/` and `/api/*` with Express. |

### Architecture in one paragraph

The app is a React 19 and TypeScript SPA. State lives in a zustand store persisted to `localStorage` under the key `oatosama-v1`. The server code is in `api/<name>.ts`. Each file exports Web-standard handlers such as `export async function POST(req: Request): Promise<Response>`, the same signature Vercel functions use. `server/dev.mjs` mounts the same files under Express for local work and tunnels. The shared contract is `src/types.ts`.

## Deploy

### Option A: Vercel

1. Import the repo into Vercel. The framework is Vite; `vercel.json` sets the build command, the `dist/` output directory and the SPA rewrites.
2. Vercel deploys `api/chat.ts` and `api/anam-session.ts` as serverless functions automatically.
3. In Project → Settings → Environment Variables, add `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `APP_URL` (your deploy URL) and, optionally, `ANAM_API_KEY` and `ANAM_PERSONA_ID`.
4. Protect your credit. Add a Vercel Firewall rate-limit rule for `/api/*`, and set a spending limit on the OpenRouter key in its dashboard.

### API abuse protection

`api/_guard.ts` protects both routes:

- **Origin check:** a request is refused (403) unless its `Origin` or `Referer` host is one of these: `APP_URL`, a host listed in `ALLOWED_ORIGINS`, localhost, or the host the request was sent to.
- **Per-IP token bucket:** chat allows a burst of 12, then 12 per minute. Anam allows 3, then 2 per minute.
- **Size cap:** `/api/chat` also caps a whole conversation at 24,000 characters.

The bucket is in memory. Under `server/dev.mjs` (local or tunnel) that is a real limit. On Vercel each warm instance has its own bucket, so use the Firewall rule as well. curl can forge any header, so the Origin check only stops other websites from spending your credit through a visitor's browser. The rate limit and the OpenRouter spending limit are what cover scripts.

### Option B: your machine plus a tunnel

```bash
npm run build && npm start             # PORT from .env, default 5173
cloudflared tunnel --url http://localhost:5173
# or
ngrok http 5173
```

Share the HTTPS URL. HTTPS is also what the browser needs before it will allow microphone access on a non-localhost origin.

## Anam avatar integration status

This part is **stubbed** and waiting for the owner. Here is what exists now:

- **`api/anam-session.ts`:** with `ANAM_API_KEY` unset, it returns `{enabled:false}`. With a key set, it requests a session token from Anam and returns `{enabled, sessionToken, personaId}`. The endpoint URL, the request body and the response field are constants marked `TODO verify against Anam docs`.
- **`src/tutor/AvatarStage.tsx`:**
  - `useAnamSession()` calls that endpoint when a class starts, but only when `ANAM_SDK_READY` is `true`. Until then no paid session token is minted.
  - The hidden `<video id="anam-video">` replaces the drawn avatar only once the SDK sets `streamReady`, so the stage never shows an empty box.
  - A comment marks where the SDK attaches.

What is left to do:

1. Check the session-token endpoint, body and response against the current Anam docs.
2. Add the Anam JS SDK: `npm i @anam-ai/js-sdk`.
3. Set `ANAM_SDK_READY = true`, create the client from `sessionToken`, stream to `#anam-video`, and then set `streamReady`.
4. Route the tutor's replies to the avatar's talk or speak method in place of `speechSynthesis` (see `say()` in `TutorPage.tsx`).
5. Optionally, let Anam handle the mic in place of the Web Speech recogniser.

## Credits and references

- **Design method:** follows the principles of HKUDS Game-Anything (MIT), in particular "knowledge must decide outcomes" and "every rule cites a source" (`RuleSource` in `src/types.ts`).
- **Japanese content:**
  - Makino & Tsutsui, *A Dictionary of Basic / Intermediate Japanese Grammar* (The Japan Times).
  - 新完全マスター文法 / 語彙 N3, N2 (スリーエーネットワーク).
  - 文化庁「敬語の指針」(2007).
  - Some entry-level citations have not been checked against the printed books yet.
- **AI content:**
  - Russell & Norvig, *AI: A Modern Approach* (4th ed.).
  - Goodfellow, Bengio & Courville, *Deep Learning* (2016).
  - Bishop, *PRML*.
  - Sutton & Barto, *Reinforcement Learning*.
  - The original papers: Adam, dropout, batch norm, ResNet, LSTM, ReAct, Toolformer, RAG, SHAP, LIME, SMOTE, and others. Each card's `rule.source` names its paper.
- **Sound:** original, synthesized in the browser with the Web Audio API; no audio assets.
- **Libraries:** React, react-router, zustand, react-markdown, react-force-graph-2d, Vite and Express.

## Known limitations

- **Speech recognition works best in Chrome or Edge.** Firefox has no Web Speech recognition, and the game falls back to typing only. Microphone input needs HTTPS or localhost.
- **Progress is stored only in this browser's `localStorage`.** There are no accounts and no sync, and clearing site data resets progress.
- **Balance is tuned by simulation, not by playtesting.** Real players also get the quick-cast ×1.25 bonus, so informed play is somewhat easier than the simulated 86–88%.
- **The system prompt is built in the browser.** `/api/chat` therefore still accepts a client `system` message. Moving prompt building to the server would close that gap.
- **Answer matching has limits.** It is exact after normalisation, plus one typo. Templated patterns such as お〜になる accept only the listed example forms.
- **Renaming a Knowledge Map node does not rewrite `[[Old Title]]` links** in other notes.
- **The Anam video avatar is not wired up yet** (see above).
