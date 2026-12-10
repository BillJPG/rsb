# Knowledge base and retrieval (RAG) for Oato-sensei

Code: `src/kb/index.ts` (documents, tokenizer, BM25 search; pure TypeScript, no Node or DOM APIs) and `src/agent/sources.ts` (the tutor's retrieval path: relevance and level filters, follow-ups, `[S#]` labels). Both run in the browser, which is where the agent loop runs (also in the static preview build), and in vitest and `scripts/eval.ts`. The `/api/chat` serverless function does not import them: it only relays messages and tool schemas to the model. Tests: `src/kb/kb.test.ts`, `src/agent/__tests__/evalFixes.test.ts`. The counts below come from `npx tsx src/kb/report.ts`; rerun it after any content change.

## 1. What is in it

The tutor does not search the web. It searches a small, curated knowledge base built from the game's own content and the learner's own notes.

| Kind | Docs | What one doc holds | Built from |
| --- | ---: | --- | --- |
| `card` | 117 (JA 67: 46 N3 + 21 N2; AI 50) | name + reading, meaning, example sentence, function tags explained by the glossary, the rule, accepted answers, romaji (JA) | `src/content/ja.ts`, `src/content/ai.ts` |
| `glossary` | 76: 73 tags (JA 21, AI 52) + 3 AI concept notes | one tag (e.g. `hearsay`, `regularization`): its meaning, the cards that have it, the enemies weak to it or resisting it. Concept notes (`overfitting`, `underfitting`, `backpropagation`) define a concept no single card covers | `jaFunctionGlossary`, `aiProblemGlossary`; concept notes in `src/kb/index.ts` |
| `enemy` | 27 (JA 14, AI 13) | weaknesses and resistances explained, its moves, the domain rule behind the weakness | enemies in both decks |
| `guide` | 4 | how to play, how the tutor works, the Knowledge Map, sources and limits | hand-written in `src/kb/index.ts` |
| `note` | varies | Knowledge Map notes (markdown stripped, `[[links]]` kept as text). Notes the tutor saved are marked AI-written (see 4.8) | the store (`KnowledgeNode`); the index is rebuilt when notes change |

Core total: **224 documents** (JA 102, AI 118, course-neutral 4) plus the learner's notes. Every document carries a `source`: 119 distinct source strings across the core docs.

Document ids are deterministic: `card:<card id>`, `glossary:<course>:<tag>`, `concept:ai:<slug>`, `enemy:<enemy id>`, `guide:<slug>`, `note:<node id>`.

## 2. Sources

Every card and enemy rule (144 rules, 114 distinct citation strings) cites a published work. Grouped by work, with the number of rules citing each:

| Rules | Work |
| ---: | --- |
| 26 | Russell & Norvig, *Artificial Intelligence: A Modern Approach*, 4th ed. |
| 25 | Goodfellow, Bengio & Courville, *Deep Learning* (2016) |
| 20 | Makino & Tsutsui, *A Dictionary of Basic Japanese Grammar* (The Japan Times, 1986) |
| 17 | 新完全マスター文法 日本語能力試験N2 (スリーエーネットワーク) |
| 13 | 新完全マスター語彙 日本語能力試験N3 (スリーエーネットワーク) |
| 12 | 文化審議会答申「敬語の指針」(文化庁, 2007) |
| 12 | 新完全マスター文法 日本語能力試験N3 (スリーエーネットワーク) |
| 8 | Makino & Tsutsui, *A Dictionary of Intermediate Japanese Grammar* (The Japan Times, 1995) |
| 7 | Bishop, *Pattern Recognition and Machine Learning* (2006) |
| 7 | 新完全マスター語彙 日本語能力試験N2 (スリーエーネットワーク) |
| 5 | Sutton & Barto, *Reinforcement Learning: An Introduction*, 2nd ed. (2018) |
| 2 each | He & Garcia (2009); He et al. (2016) ResNet; Lewis et al. (2020) RAG; Lundberg & Lee (2017) SHAP; Yao et al. (2023) ReAct |
| 1 each | Chawla et al. (2002) SMOTE; Glorot & Bengio (2010); Hart, Nilsson & Raphael (1968); Hochreiter & Schmidhuber (1997); Ioffe & Szegedy (2015); Kaufman et al. (2012); Kingma & Ba (2015); Pascanu, Mikolov & Bengio (2013); Ribeiro, Singh & Guestrin (2016); Schick et al. (2023); Simonyan, Vedaldi & Zisserman (2014); Srivastava et al. (2014) |

28 works in total. A rule that cites two works counts once for each.

Glossary docs cite "Oatosama tag glossary (hand-written summary)", concept notes cite "Oatosama concept note (AI-assisted summary of Goodfellow, Bengio & Courville, Deep Learning (2016), Ch. …)", guide docs cite "Oatosama app guide", learner notes cite "Your Knowledge Map", and notes the tutor wrote cite "AI-written note in your Knowledge Map (Oato-sensei; not checked)". The tutor is told which kind of source it is quoting, so it can tell the learner when something comes from their own notes and not from a textbook.

## 3. Why these sources

- **They are what the game tests.** The cards and enemies decide combat, so the tutor explains exactly the rules the learner just failed in Play. The tutor and the game never disagree.
- **They are standard references.** Makino & Tsutsui and 新完全マスター are standard JLPT study books; 敬語の指針 is the official keigo guideline. Russell & Norvig, Goodfellow et al., Bishop and Sutton & Barto are the usual university AI and ML textbooks, and the papers are the original sources for each technique.
- **They are small and checkable.** 224 short documents can be read and corrected by hand, which a scraped corpus could not.
- **The glossary and enemy docs connect the facts.** A question like "hearsay vs conjecture" or "how do I beat the Overfit Slime?" is answered by a doc that already lists the related cards, so retrieval returns the relationship and not just one fact.
- **Notes make it personal.** The learner's own mnemonics are searched too. Lessons the tutor saves are searchable by the search tool but labelled AI-written and kept out of automatic retrieval, so the model's own output does not become evidence for later answers.

## 4. How retrieval works

1. **Tokenizer** (`tokenize`). Text is NFKC-normalised, lowercased, and katakana is folded to hiragana. Japanese has no spaces, so runs of kana and kanji become **character bigrams**, and each kanji is also kept as a unigram so a one-kanji word such as 雷 still matches inside a sentence. Latin runs become **word tokens** with a small stop-word list and a light stemmer (overfitting → overfit, regularisation = regularization, gradients → gradient). `A*` is kept as the token `astar`.
2. **BM25** (k1 = 1.2, b = 0.75). Title tokens count 3 times.
3. **Exact-match boost.** Each doc has keys (card name, reading, accepted answers, romaji slug from the card id, enemy name, tag, note title). A query equal to a key after normalisation gets +12, so `わけにはいかない`, `wake ni wa ikanai`, `ワケニハイカナイ` and `dropout` all rank their card first. A key inside a longer query gets +4.
4. **Filters.** `course` keeps that course plus course-neutral guides. `kinds` restricts the doc kind. `k` caps the number of hits.
5. **Snippet.** The sentence with the most query tokens, plus the next sentence if it fits, capped at 220 characters.
6. **Tutor retrieval** (`src/agent/sources.ts`). The app does not call `search` directly. `TutorPage` builds one BM25 index over the core docs plus the learner's notes (`tutorIndex(nodes)`, rebuilt when the notes change), and the agent loop calls `retrieveForTutor(index, text, course, k = 4, level)` before the first model call. The `search_knowledge_base` tool uses the same path (`searchRelevant`). Steps:
   1. **Query.** Stage directions are not searched, except that a Rapid Fire result searches the missed card names. A short follow-up (`isFollowUp`: no content words, as in "Why?" or "give me another example", or at most 40 characters with one content word and a back-reference such as "why does it happen?") is searched together with the previous learner question (`followUpQuery`). If that still finds nothing, the sources cited in the previous answer are carried over. The trace shows which happened.
   2. **BM25** top k + 3 hits for the course.
   3. **Relevance filter** (`relevantHits`). Generic question words ("what", "mean", "grammar", "pattern", "example", "another", …) do not count as content words. A hit is kept when (a) the query contains one of its names in full (card or glossary title, an exact key, or a card tag; Latin script only, so "hearsay" names the `hearsay` glossary and every hearsay card, but "simple" alone does not name the `simple-model` tag), or (b) it contains at least two of the query's content words, or more than half of them. Kept hits must also score at least 30% of the best kept hit. Rule (a) was added after a review found that "how do I express hearsay politely" lost all its hits and the tutor falsely said "not in my notes". Enemy, guide and note titles do not count as names ("rain" does not name the enemy "Rain Woman").
   4. **Level filter** (`atLevel`, Japanese). For an N3 learner, N2 cards are dropped unless the question names the card (name, reading or an accepted answer).
   5. **AI-written notes** (`aiWritten`) are dropped from automatic retrieval (see 8).
   6. Up to **k = 4** hits get labels `[S1]`…`[S4]` in a `SourceRegistry`. Hits found later by the search tool continue the numbering, and a doc keeps its label within one answer.
7. **Grounded prompt.** `formatSourcesBlock` renders each hit as `[S1] Title (kind, course; source: …)` followed by its text, capped at `SOURCE_TEXT_CAP` = 480 characters per source. With no hits it says "(no matching sources were found in the knowledge base)". The V3 prompt (`src/agent/prompts.ts`) tells the model to cite labels inline, never invent one, and say "I'm not sure — that's not in my notes" when the sources do not cover a claim. After the answer, `enforceCitations` removes any `[S#]` that does not match a retrieved source.
8. **AI-written notes.** `save_note_to_map` and "Save lesson to Knowledge Map" write a first line "Written by Oato-sensei (AI)". `notesToDocs` marks such notes `aiWritten: true` with the source "AI-written note in your Knowledge Map (Oato-sensei; not checked)". Automatic retrieval skips them. The search tool can still return them with that label, and the V3 prompt says they are not evidence.

## 5. Retrieval evaluation (offline, deterministic)

The ranking cases below run in `npx vitest run src/kb` (20 tests, all passing). The tutor-path cases (relevance filter, level filter, follow-ups, AI-written notes) run in `src/agent/__tests__/evalFixes.test.ts`, and the end-to-end cases (`eval/cases.json`, 17 cases including paraphrase recall C13/C14 and follow-ups C15/C16) in `src/agent/__tests__/eval.test.ts` and `npm run eval`. They test retrieval and the agent workflow, not the LLM's answers.

| Query | Expected | Result |
| --- | --- | --- |
| `わけにはいかない` | card 〜わけにはいかない at #1 | pass |
| `wake ni wa ikanai` (romaji) | same card at #1 | pass |
| `ワケニハイカナイ` (katakana) | same card at #1 | pass |
| `〜ざるを得ない` | card 〜ざるを得ない at #1 | pass |
| `dropout`, `Adam` | that card at #1 | pass |
| `overfitting regularization` | Overfit Slime and L2/Dropout in the top 4 | pass |
| `hearsay vs conjecture` | both glossary docs in the top 3; among cards, a hearsay card (そうだ/らしい) and a conjecture card (ようだ/はずだ/に違いない) in the top 6 | pass |
| `そうだ らしい 違い` | 〜そうだ（伝聞） and 〜らしい in the top 3 | pass |
| `雷` | card 雷 at #1 | pass |
| `vanishing gradients in a deep network` | Vanishing Gradient Wraith and Residual Connection in the top 4 | pass |
| `how does the tutor cite sources` | guide "How the AI tutor works" at #1 | pass |
| a note body (`fox merchant leaves`) | that note at #1 | pass |
| `How do I express hearsay politely?` (tutor path, N3) | `hearsay` glossary and 〜そうだ（伝聞） kept; N2 〜とのことだ dropped | pass |
| `Why?` after `What is overfitting?` (tutor path) | overfitting sources retrieved | pass |
| `who won the 2022 world cup` (tutor path) | `[]` | pass |
| empty or punctuation-only query | `[]` | pass |
| course filter `ai` | only AI and course-neutral docs | pass |

Whether grounding changes the LLM's answers (fewer hallucinations, correct citations) was checked live on gpt-4o-mini (2026-12-10): with the V3 prompt no reply contained an invented citation (17/17) and citations appeared when required in 8/10 cases after the prompt refinement; see docs/PROJECT.md Section 4.

## 6. Limitations

- **Hand-curated, partly AI-assisted.** Every card, glossary line, enemy and guide was written for this app, partly with AI assistance; the guide docs and the three concept notes in `src/kb/index.ts` were AI-written. The guide the tutor itself can cite ("Where the knowledge comes from and its limits") says this too. It has not been checked by a native-speaker panel or a domain reviewer. Errors in the content become errors in the tutor's sources.
- **Citations are not page-verified.** A rule names the book and its chapter, section or entry, but no page numbers, and nobody has checked each claim against the printed page. The 新完全マスター citations often name only the book.
- **Coverage is partial.** 67 Japanese cards (46 N3, 21 N2) are a small sample of the N3 and N2 grammar and vocabulary lists. The AI deck covers 50 core techniques, not the full field. When a question is outside the knowledge base, retrieval returns weak or unrelated hits and the tutor must say it has no source.
- **No audio or pitch accent.** The knowledge base is text only. There is no pronunciation, pitch accent or listening data.
- **Lexical search only.** BM25 matches words and character bigrams, not meaning. It has no semantic embeddings. Paraphrases with no shared words ("making the net forget random neurons" for dropout) can miss (the tutor then says it has no source), English questions about a Japanese pattern work only through the English meaning and glossary text, and romaji works only for the pattern's own romaji slug (e.g. `wake ni wa ikanai`), not for arbitrary romaji sentences. Bigrams can also give false matches on common kana pairs; IDF down-weights them but does not remove them.
- **User notes are unverified.** Notes the learner wrote are their own words. They are searched like any other doc and labelled "Your Knowledge Map" so the tutor and learner know they are not textbook sources, but they can be wrong.
- **AI-written notes.** Notes saved by the tutor are model output. They are labelled AI-written and excluded from automatic retrieval, but the search tool can still return them, and a model could still cite one. Notes saved before this marker existed are not marked.
- **Follow-up detection is a heuristic.** A long follow-up with its own unrelated words is searched on its own; a short new question with one content word and "it"/"that" may be merged with the previous question.
- **Small-corpus scoring.** With 224 docs, IDF values are noisy, and the glossary docs (which repeat tag names) often outrank individual cards on concept queries. This is acceptable because those docs list the related cards, but it is a tuning choice, not a measured optimum.
