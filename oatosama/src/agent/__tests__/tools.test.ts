import { describe, expect, it } from 'vitest'
import { executeTool, toolSchemas, withCardLinks } from '../tools'
import { SourceRegistry } from '../sources'
import { memoryCtx, SAMPLE_JA_STATS } from '../testCtx'
import { validateArgs } from '../validate'

describe('tools', () => {
  it('exposes 5 OpenAI-style tools with valid names', () => {
    const t = toolSchemas()
    expect(t.map((x) => x.function.name)).toEqual(['search_knowledge_base', 'get_learner_profile', 'make_practice_round', 'add_to_focus_deck', 'save_note_to_map'])
    for (const x of t) expect(x.function.name).toMatch(/^[a-z_]{1,40}$/)
  })

  it('validates arguments and fails safely', () => {
    const ctx = memoryCtx('ja')
    const reg = new SourceRegistry()
    expect(executeTool('search_knowledge_base', '{}', ctx, reg)).toMatchObject({ ok: false, summary: expect.stringMatching(/query is required/) })
    expect(executeTool('search_knowledge_base', '{not json', ctx, reg)).toMatchObject({ ok: false, summary: expect.stringMatching(/not valid JSON/) })
    expect(executeTool('search_knowledge_base', '{"query":"x","course":"fr"}', ctx, reg).ok).toBe(false)
    expect(executeTool('search_knowledge_base', '{"query":"x","extra":1}', ctx, reg).summary).toMatch(/not allowed/)
    expect(executeTool('save_note_to_map', { title: 'a'.repeat(61), body: 'b' }, ctx, reg).ok).toBe(false)
    expect(executeTool('add_to_focus_deck', { card_ids: [] }, ctx, reg).ok).toBe(false)
    expect(executeTool('add_to_focus_deck', { card_ids: ['ai-dropout'] }, ctx, reg)).toMatchObject({ ok: false, content: expect.stringMatching(/None of these/) })
    expect(executeTool('rm_rf', {}, ctx, reg).ok).toBe(false)
    expect(validateArgs({ type: 'object', properties: { n: { type: 'integer' } } }, { n: 1.5 }).ok).toBe(false)
  })

  it('search labels hits [S#] and keeps labels stable across calls', () => {
    const ctx = memoryCtx('ja')
    const reg = new SourceRegistry()
    const a = executeTool('search_knowledge_base', { query: 'らしい' }, ctx, reg)
    const b = executeTool('search_knowledge_base', { query: 'らしい hearsay' }, ctx, reg)
    expect(a.hits?.[0]).toMatchObject({ label: 'S1', title: '〜らしい' })
    expect(b.hits?.find((h) => h.title === '〜らしい')?.label).toBe('S1')
    expect(a.content).toContain('[S1] 〜らしい')
  })

  it('profile has weak cards with accuracy and no default name', () => {
    const ctx = memoryCtx('ja', { stats: SAMPLE_JA_STATS })
    const r = executeTool('get_learner_profile', {}, ctx, new SourceRegistry())
    const p = JSON.parse(r.content)
    expect(p.weakCards[0]).toMatchObject({ id: 'ja-n3-rashii', accuracy: 0.2 })
    expect(p.name).toBeUndefined()
    expect(JSON.parse(executeTool('get_learner_profile', {}, memoryCtx('ja', { playerName: 'Mew' }), new SourceRegistry()).content).name).toBe('Mew')
  })

  it('practice, focus deck and notes act on the context', () => {
    const ctx = memoryCtx('ja', { stats: SAMPLE_JA_STATS })
    const reg = new SourceRegistry()
    executeTool('make_practice_round', {}, ctx, reg)
    expect(ctx.practiced[0].map((c) => c.id)).toEqual(['ja-n3-rashii', 'ja-n3-sou-da-hearsay', 'ja-n3-noni'])
    const f = executeTool('add_to_focus_deck', { card_ids: ['ja-n3-noni', '〜らしい', 'bogus'] }, ctx, reg)
    expect(ctx.deck).toEqual(['ja-n3-noni', 'ja-n3-rashii'])
    expect(f.content).toMatch(/Unknown ids ignored: bogus/)
    expect(f.content).toContain('/play/ja?focus=')
    executeTool('save_note_to_map', { title: 'Hearsay', body: '〜らしい vs そうだ: both report hearsay.' }, ctx, reg)
    expect(ctx.notes[0].body).toContain('[[〜らしい]]')
  })

  it('withCardLinks does not duplicate existing links', () => {
    expect(withCardLinks('See [[〜らしい]].', 'ja')).toBe('See [[〜らしい]].')
  })
})
