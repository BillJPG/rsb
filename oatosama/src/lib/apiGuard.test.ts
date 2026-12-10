import { beforeEach, describe, expect, it } from 'vitest'
import { _resetBuckets, guard, originAllowed } from '../../api/_guard'
import { POST as chat } from '../../api/chat'

const req = (headers: Record<string, string>, body?: unknown) =>
  new Request('http://localhost:5173/api/chat', { method: 'POST', headers: { host: 'oato.example', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })

describe('api guard', () => {
  beforeEach(() => _resetBuckets())
  it('allows localhost and same-host origins, refuses others and missing origin', () => {
    expect(originAllowed(req({ origin: 'http://localhost:5330' }))).toBe(true)
    expect(originAllowed(req({ origin: 'https://oato.example' }))).toBe(true)
    expect(originAllowed(req({ referer: 'https://oato.example/tutor/ja' }))).toBe(true)
    expect(originAllowed(req({ origin: 'https://evil.example' }))).toBe(false)
    expect(originAllowed(req({}))).toBe(false)
  })
  it('rate-limits per IP', () => {
    const r = () => req({ origin: 'http://localhost', 'x-oato-client-ip': '1.2.3.4' })
    const limit = { burst: 3, perMinute: 1 }
    expect([guard('t', r(), limit), guard('t', r(), limit), guard('t', r(), limit)]).toEqual([null, null, null])
    expect(guard('t', r(), limit)?.status).toBe(429)
    expect(guard('t', req({ origin: 'http://localhost', 'x-oato-client-ip': '5.6.7.8' }), limit)).toBeNull()
  })
  it('/api/chat refuses foreign origins and oversized conversations', async () => {
    expect((await chat(req({ origin: 'https://evil.example' }, { messages: [{ role: 'user', content: 'hi' }] }))).status).toBe(403)
    const big = Array.from({ length: 5 }, () => ({ role: 'user', content: 'x'.repeat(6000) }))
    const res = await chat(req({ origin: 'http://localhost' }, { messages: big }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'conversation too long' })
  })
})
