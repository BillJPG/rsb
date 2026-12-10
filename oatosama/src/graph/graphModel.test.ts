import { describe, expect, it } from 'vitest'
import type { KnowledgeNode } from '../types'
import { buildEdges, buildTree, parseMindMap, parseVideoUrl, parseWikilinks, wikilinksToMarkdown } from './graphModel'

const mk = (id: string, title: string, body = '', links: string[] = []): KnowledgeNode => ({
  id, title, kind: 'note', body, links, createdAt: 0, updatedAt: 0,
})

describe('wikilinks', () => {
  it('parses titles and aliases, de-dupes case-insensitively', () => {
    expect(parseWikilinks('see [[Dropout]] and [[dropout|drop]] and [[ 〜べきだ ]]')).toEqual(['Dropout', '〜べきだ'])
  })
  it('converts to markdown links', () => {
    expect(wikilinksToMarkdown('[[A b|x]]')).toBe('[x](#wiki/A%20b)')
  })
})

describe('edges', () => {
  it('merges explicit + wiki edges, undirected, no dangling', () => {
    const e = buildEdges([mk('a', 'A', '[[b title]] [[nope]]', ['b', 'zz']), mk('b', 'B title', '', ['a']), mk('c', 'C', '[[A]]')])
    expect(e).toHaveLength(2)
    expect(e.find((x) => x.target === 'b' || x.source === 'b')?.kind).toBe('explicit')
  })
})

describe('video', () => {
  it('embeds youtube variants', () => {
    expect(parseVideoUrl('https://www.youtube.com/watch?v=aircAruvnKk').type).toBe('youtube')
    expect(parseVideoUrl('https://youtu.be/aircAruvnKk?t=30')).toMatchObject({ embed: 'https://www.youtube-nocookie.com/embed/aircAruvnKk?start=30' })
    expect(parseVideoUrl('https://youtube.com/shorts/aircAruvnKk').type).toBe('youtube')
  })
  it('embeds vimeo', () => {
    expect(parseVideoUrl('https://vimeo.com/76979871')).toMatchObject({ type: 'vimeo', id: '76979871' })
  })
  it('rejects bad ids, hosts and schemes', () => {
    expect(parseVideoUrl('https://youtube.com/watch?v=<script>').type).toBe('link')
    expect(parseVideoUrl('https://evil.com/embed/aircAruvnKk').type).toBe('link')
    expect(parseVideoUrl('https://youtube.com.evil.com/watch?v=aircAruvnKk').type).toBe('link')
    expect(parseVideoUrl('javascript:alert(1)').type).toBe('invalid')
  })
})

describe('mind map', () => {
  it('parses fenced json, caps size and depth', () => {
    const deep = { title: 'L1', children: [{ title: 'L2', children: [{ title: 'L3', children: [{ title: 'L4' }] }] }] }
    const kids = Array.from({ length: 20 }, (_, i) => ({ title: `k${i}`, note: 'n' }))
    const r = parseMindMap('```json\n' + JSON.stringify({ title: 'T', children: [deep, ...kids] }) + '\n```')
    const count = (xs: typeof r.children): number => xs.reduce((s, x) => s + 1 + count(x.children), 0)
    expect(count(r.children)).toBe(12)
    expect(r.children[0].children[0].children[0].children).toEqual([])
  })
  it('throws on junk', () => {
    expect(() => parseMindMap('sorry, no')).toThrow()
    expect(() => parseMindMap('{"title":"x","children":[]}')).toThrow()
  })
  it('builds a tree without cycles', () => {
    const nodes = { r: mk('r', 'R', '', ['a']), a: mk('a', 'A', '', ['r', 'b']), b: mk('b', 'B', '', ['a']) }
    const t = buildTree(nodes.r, nodes)
    expect(t.children[0].children[0].node.id).toBe('b')
    expect(t.children[0].children[0].children).toEqual([])
  })
})
