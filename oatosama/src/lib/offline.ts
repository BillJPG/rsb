// Canned AI replies used when no OPENROUTER_API_KEY is set (server) or in the static preview build (client).
// These serve V1/V2 turns, stage directions and the JSON note summary. V3 learner turns are answered by the
// deterministic tool-using planner in src/agent/offlinePlanner.ts instead (grounded, with real [S#] citations).
// Pure: no Node or DOM APIs.
interface Msg {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** Canned replies so the UI still demos without a key. Clearly marked. */
export function offlineReply(messages: Msg[], json: boolean): string {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content.trim() ?? ''
  const short = lastUser.replace(/\s+/g, ' ').slice(0, 80)
  if (json) {
    const words = short
      .split(/[\s,.;:!?、。]+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 1)
      .slice(0, 5)
    return JSON.stringify({
      title: `[offline demo] ${short.slice(0, 40) || 'Lesson'}`,
      body: `[offline demo] Summary unavailable without OPENROUTER_API_KEY.\n\n> ${short || '(empty)'}`,
      children: (words.length ? words : ['idea']).map((w) => ({ title: w, children: [] })),
    })
  }
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  const ja = /teaching Japanese|JLPT|learn Japanese/.test(system)
  if (!lastUser) return '[offline demo] Hello! Say something and I will answer once the server has an API key.'
  // The tutor UI sends hidden "(Stage direction: ...)" turns; give them sensible canned answers.
  if (lastUser.startsWith('(Stage direction:')) {
    if (/Rapid Fire/i.test(lastUser)) {
      const misses = [...lastUser.matchAll(/^MISS (.+?) \((.+?)\) —/gm)].map((m) => `${m[1]} = ${m[2]}`)
      return misses.length
        ? `[offline demo] Nice effort! Quick review:\n\n${misses.map((x) => `- ${x}`).join('\n')}\n\nWe'll drill these again next round. 頑張って！`
        : '[offline demo] Perfect round! すごい！ Ready for a harder one?'
    }
    // Privacy: the tutor only knows a name the learner set themselves (otherwise "The learner").
    const raw = /Stage direction: (.+?) just joined/.exec(lastUser)?.[1]
    const name = raw && raw !== 'The learner' ? raw : null
    return ja
      ? `[offline demo] こんにちは${name ? `、${name}さん` : ''}！ Welcome to class. Warm-up: how would you say "I can't very well skip work today" using 〜わけにはいかない?`
      : `[offline demo] Hi${name ? ` ${name}` : ''}! Welcome to class. Warm-up: in your own words, what does it mean for a machine to "learn"? Ask me about any card and I'll answer from my notes, with sources.`
  }
  return ja
    ? `[offline demo] いいですね！ You said: "${short}". Now try making one sentence with 〜わけにはいかない — e.g. 明日は試験だから、休むわけにはいかない。 What would you say?`
    : `[offline demo] Good question about "${short}". Intuition first: think of a model as a function that learns from examples. Can you name one example where this idea shows up?`
}

