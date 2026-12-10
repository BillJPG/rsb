import { beforeEach, describe, expect, it } from 'vitest'
import { _resetBuckets } from '../../../api/_guard'
import { POST, validate } from '../../../api/chat'
import { toolSchemas } from '../tools'

const tool = (name: string, extra: object = {}) => ({ type: 'function', function: { name, description: 'd', parameters: { type: 'object', properties: {} }, ...extra } })
const msgs = [{ role: 'user', content: 'hi' }]

describe('/api/chat tool validation', () => {
  beforeEach(() => _resetBuckets())
  it('accepts the agent tools and a tool-call history', () => {
    const v = validate({
      messages: [
        { role: 'system', content: 's' },
        { role: 'user', content: 'quiz me' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call_1_1', type: 'function', function: { name: 'get_learner_profile', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'call_1_1', content: '{"weakCards":[]}' },
      ],
      tools: toolSchemas(),
    })
    expect(typeof v).toBe('object')
    if (typeof v === 'object') expect(v.tools).toHaveLength(5)
  })
  it('rejects bad tools', () => {
    expect(validate({ messages: msgs, tools: Array.from({ length: 9 }, (_, i) => tool(`t_${'abcdefghi'[i]}`)) })).toBe('at most 8 tools')
    expect(validate({ messages: msgs, tools: [tool('Bad-Name')] })).toMatch(/must match/)
    expect(validate({ messages: msgs, tools: [tool('a'.repeat(41))] })).toMatch(/must match/)
    expect(validate({ messages: msgs, tools: [tool('a'), tool('a')] })).toBe('duplicate tool name')
    expect(validate({ messages: msgs, tools: [tool('a', { parameters: { type: 'object', description: 'x'.repeat(3000) } })] })).toBe('tool schema too large')
    expect(validate({ messages: msgs, tools: [tool('a', { parameters: 'nope' })] })).toMatch(/JSON schema/)
    expect(validate({ messages: msgs, tools: 'x' })).toBe('tools must be an array')
    expect(validate({ messages: msgs, tools: [tool('a')], json: true })).toMatch(/cannot be combined/)
  })
  it('rejects malformed tool messages', () => {
    expect(validate({ messages: [{ role: 'tool', tool_call_id: 'x', content: 'r' }] })).toMatch(/earlier tool call/)
    expect(validate({ messages: [{ role: 'assistant', content: null, tool_calls: [{ id: 'bad id', type: 'function', function: { name: 'a', arguments: '{}' } }] }] })).toMatch(/id is invalid/)
    expect(validate({ messages: [{ role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'a', arguments: 'x'.repeat(4001) } }] }] })).toMatch(/arguments/)
    expect(validate({ messages: [{ role: 'assistant', content: null }] })).toBe('content must be a string')
  })
  it('without a key answers offline (the client then runs the offline planner)', async () => {
    const prev = process.env.OPENROUTER_API_KEY
    delete process.env.OPENROUTER_API_KEY
    const res = await POST(new Request('http://localhost/api/chat', { method: 'POST', headers: { origin: 'http://localhost' }, body: JSON.stringify({ messages: msgs, tools: toolSchemas() }) }))
    if (prev !== undefined) process.env.OPENROUTER_API_KEY = prev
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ offline: true, model: 'offline-demo' })
  })
})
