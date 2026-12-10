import { describe, expect, it } from 'vitest'
import { CASES, runCase } from '../eval/suite'
import type { CallModel } from '../loop'

// The canonical suite (eval/cases.json, also run by `npm run eval`), here with the deterministic
// offline planner (what runs with no API key), so a regression fails `vitest run`.
// Live-model results: `npm run eval -- --live` (pending live run).
const offline: CallModel = async () => ({ reply: '[offline demo] canned', model: 'offline-demo', offline: true })

describe('eval/cases.json (offline planner)', () => {
  it('has at least 3 cases, including recall and multi-turn cases', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(3)
    expect(CASES.some((c) => c.setup.history?.length && c.expected.noAbstain)).toBe(true)
  })
  it.each(CASES.map((c) => [c.id, c] as const))('%s', async (_id, c) => {
    const out = await runCase(c, offline)
    expect(out.failures).toEqual([])
  })
})
