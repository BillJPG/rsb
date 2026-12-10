// "Load demo map": a small linked map for both courses so the demo never looks empty. Idempotent (fixed ids).
import type { KnowledgeNode } from '../types'
import { cardById } from '../content'

type Seed = Partial<KnowledgeNode> & Pick<KnowledgeNode, 'id' | 'title' | 'kind'>

function cardSeed(id: string, cardId: string, fallbackTitle: string, links: string[] = []): Seed {
  const c = cardById(cardId)
  return {
    id,
    kind: 'card',
    cardId: c ? cardId : undefined,
    course: c?.course ?? (cardId.startsWith('ja-') ? 'ja' : 'ai'),
    title: c?.name ?? fallbackTitle,
    body: c ? `**${c.meaning}**${c.example ? `\n\n> ${c.example}` : ''}` : '',
    links,
  }
}

export function demoSeeds(): Seed[] {
  const wake = cardById('ja-n3-wake-ni-wa-ikanai')?.name ?? '〜わけにはいかない'
  const beki = cardById('ja-n3-beki-da')?.name ?? '〜べきだ'
  const okage = cardById('ja-n3-okage-de')?.name ?? '〜おかげで'
  const sei = cardById('ja-n3-sei-de')?.name ?? '〜せいで'
  return [
    // ---- Japanese ----
    {
      id: 'demo-ja-root',
      kind: 'mindmap',
      course: 'ja',
      title: 'JLPT N3 Grammar',
      body: 'Root of my N3 grammar map. Branches: obligation, cause & effect.\n\nSee also [[Study plan]].',
      links: ['demo-ja-obligation', 'demo-ja-cause'],
    },
    {
      id: 'demo-ja-obligation',
      kind: 'note',
      course: 'ja',
      title: 'Obligation & duty',
      body: `Two ways to say "must / should":\n\n- [[${wake}]]: *can't very well* (social reason)\n- [[${beki}]]: *ought to* (opinion, advice)`,
      links: ['demo-ja-wake', 'demo-ja-beki'],
    },
    cardSeed('demo-ja-wake', 'ja-n3-wake-ni-wa-ikanai', '〜わけにはいかない'),
    cardSeed('demo-ja-beki', 'ja-n3-beki-da', '〜べきだ'),
    {
      id: 'demo-ja-cause',
      kind: 'note',
      course: 'ja',
      title: 'Cause: good vs bad result',
      body: `[[${okage}]] thanks to (good result) vs [[${sei}]] because of (bad result, blame).\n\nTip: same grammar slot, opposite feeling.`,
      links: ['demo-ja-okage', 'demo-ja-sei'],
    },
    cardSeed('demo-ja-okage', 'ja-n3-okage-de', '〜おかげで'),
    cardSeed('demo-ja-sei', 'ja-n3-sei-de', '〜せいで'),
    // ---- AI ----
    {
      id: 'demo-ai-root',
      kind: 'mindmap',
      course: 'ai',
      title: 'Foundations of AI',
      body: 'Root of my AI map.\n\nLinks to [[Neural networks]] and [[Overfitting]]. Revisit in [[Study plan]].',
      links: ['demo-ai-nn', 'demo-ai-overfit'],
    },
    {
      id: 'demo-ai-nn',
      kind: 'note',
      course: 'ai',
      title: 'Neural networks',
      body: 'Layers of weighted sums + non-linearities. Trained by [[Gradient Descent]].\n\nWatch: [[3Blue1Brown: What is a neural network?]]',
      links: ['demo-ai-gd'],
    },
    cardSeed('demo-ai-gd', 'ai-gradient-descent', 'Gradient Descent'),
    {
      id: 'demo-ai-video',
      kind: 'video',
      course: 'ai',
      title: '3Blue1Brown: What is a neural network?',
      body: 'Visual intro to neurons, layers and weights. Great before the [[Neural networks]] note.',
      videoUrl: 'https://www.youtube.com/watch?v=aircAruvnKk',
      links: [],
    },
    {
      id: 'demo-ai-overfit',
      kind: 'note',
      course: 'ai',
      title: 'Overfitting',
      body: 'Model memorises training data, fails on new data.\n\nFixes: [[Dropout]], early stopping, more data.',
      links: ['demo-ai-dropout'],
    },
    cardSeed('demo-ai-dropout', 'ai-dropout', 'Dropout'),
    // ---- shared ----
    {
      id: 'demo-plan',
      kind: 'note',
      title: 'Study plan',
      body: '1. Play one run per course per day.\n2. Review weak cards in **AI Class**.\n3. Write a note for every new card. Use `[[double brackets]]` to link ideas.',
      links: [],
    },
  ]
}
