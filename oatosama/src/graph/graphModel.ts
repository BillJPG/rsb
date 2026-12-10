// Pure helpers for the Knowledge Map. No React, no store: easy to unit test.
import type { CourseId, KnowledgeNode, NodeKind } from '../types'

export const KIND_COLOR: Record<NodeKind, string> = {
  card: '#f5b14c',
  note: '#8fb8ff',
  video: '#ff6b81',
  mindmap: '#b48cff',
}
export const COURSE_RING: Record<CourseId, string> = { ja: '#ff8fc8', ai: '#8fe3b0' }
export const KIND_LABEL: Record<NodeKind, string> = { card: 'Cards', note: 'Notes', video: 'Videos', mindmap: 'Mind maps' }
export const COURSE_LABEL: Record<CourseId, string> = { ja: 'Japanese', ai: 'Foundations of AI' }

// ---------- wikilinks ----------

const WIKI_RE = /\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g

/** Titles referenced by [[Title]] or [[Title|alias]] in a markdown body (trimmed, de-duplicated case-insensitively). */
export function parseWikilinks(body: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of body.matchAll(WIKI_RE)) {
    const t = m[1].trim()
    const k = t.toLowerCase()
    if (t && !seen.has(k)) {
      seen.add(k)
      out.push(t)
    }
  }
  return out
}

export const WIKI_HREF = '#wiki/'

/** Turn [[Title|alias]] into markdown links react-markdown can render; the `a` renderer intercepts WIKI_HREF. */
export function wikilinksToMarkdown(body: string): string {
  return body.replace(WIKI_RE, (_all, title: string, alias?: string) => {
    const text = (alias ?? title).trim().replace(/[[\]\\]/g, '\\$&')
    return `[${text}](${WIKI_HREF}${encodeURIComponent(title.trim())})`
  })
}

export function titleIndex(nodes: KnowledgeNode[]): Map<string, KnowledgeNode> {
  const m = new Map<string, KnowledgeNode>()
  for (const n of nodes) {
    const k = n.title.trim().toLowerCase()
    if (!m.has(k)) m.set(k, n)
  }
  return m
}

export function findByTitle(nodes: KnowledgeNode[], title: string): KnowledgeNode | undefined {
  const k = title.trim().toLowerCase()
  return nodes.find((n) => n.title.trim().toLowerCase() === k)
}

// ---------- edges ----------

export interface Edge {
  source: string
  target: string
  kind: 'explicit' | 'wiki'
}

/** Undirected, de-duplicated edges from explicit links plus resolved wikilinks. Self-loops and dangling ids dropped. */
export function buildEdges(nodes: KnowledgeNode[]): Edge[] {
  const ids = new Set(nodes.map((n) => n.id))
  const byTitle = titleIndex(nodes)
  const seen = new Map<string, Edge>()
  const add = (a: string, b: string, kind: Edge['kind']) => {
    if (a === b || !ids.has(a) || !ids.has(b)) return
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    const prev = seen.get(key)
    if (!prev) seen.set(key, { source: a, target: b, kind })
    else if (kind === 'explicit') prev.kind = 'explicit'
  }
  for (const n of nodes) {
    for (const l of n.links) add(n.id, l, 'explicit')
    for (const t of parseWikilinks(n.body)) {
      const target = byTitle.get(t.toLowerCase())
      if (target) add(n.id, target.id, 'wiki')
    }
  }
  return [...seen.values()]
}

export function degrees(edges: Edge[]): Map<string, number> {
  const d = new Map<string, number>()
  for (const e of edges) {
    d.set(e.source, (d.get(e.source) ?? 0) + 1)
    d.set(e.target, (d.get(e.target) ?? 0) + 1)
  }
  return d
}

export function neighbours(edges: Edge[]): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>()
  const add = (a: string, b: string) => {
    let s = m.get(a)
    if (!s) m.set(a, (s = new Set()))
    s.add(b)
  }
  for (const e of edges) {
    add(e.source, e.target)
    add(e.target, e.source)
  }
  return m
}

// ---------- video ----------

export type VideoInfo =
  | { type: 'youtube'; id: string; embed: string }
  | { type: 'vimeo'; id: string; embed: string }
  | { type: 'link'; href: string }
  | { type: 'invalid' }

const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'])
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'])
const YT_ID = /^[A-Za-z0-9_-]{11}$/
const VIMEO_ID = /^\d{1,12}$/

/** Parse a video URL safely. Only YouTube / Vimeo become embeds; other http(s) URLs become plain links. */
export function parseVideoUrl(raw: string): VideoInfo {
  const s = raw.trim()
  if (!s) return { type: 'invalid' }
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return { type: 'invalid' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { type: 'invalid' }
  const host = u.hostname.toLowerCase()
  const parts = u.pathname.split('/').filter(Boolean)
  let yt: string | undefined
  if (host === 'youtu.be') yt = parts[0]
  else if (YT_HOSTS.has(host)) {
    if (parts[0] === 'watch') yt = u.searchParams.get('v') ?? undefined
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')) yt = parts[1]
  }
  if (yt !== undefined) {
    if (!YT_ID.test(yt)) return { type: 'link', href: u.href }
    const t = Number.parseInt(u.searchParams.get('t') ?? u.searchParams.get('start') ?? '', 10)
    const start = Number.isFinite(t) && t > 0 ? `?start=${t}` : ''
    return { type: 'youtube', id: yt, embed: `https://www.youtube-nocookie.com/embed/${yt}${start}` }
  }
  if (VIMEO_HOSTS.has(host)) {
    const id = host === 'player.vimeo.com' ? (parts[0] === 'video' ? parts[1] : undefined) : parts.find((p) => VIMEO_ID.test(p))
    if (id && VIMEO_ID.test(id)) return { type: 'vimeo', id, embed: `https://player.vimeo.com/video/${id}` }
  }
  return { type: 'link', href: u.href }
}

// ---------- mind map tree ----------

export interface TreeItem {
  node: KnowledgeNode
  depth: number
  parentId: string | null
  children: TreeItem[]
}

/** Tree from a root following explicit links (depth-first, each node once). */
export function buildTree(root: KnowledgeNode, nodes: Record<string, KnowledgeNode>, maxDepth = 6): TreeItem {
  const visited = new Set<string>([root.id])
  const walk = (n: KnowledgeNode, depth: number, parentId: string | null): TreeItem => {
    const item: TreeItem = { node: n, depth, parentId, children: [] }
    if (depth >= maxDepth) return item
    for (const id of n.links) {
      const c = nodes[id]
      if (!c || visited.has(id)) continue
      visited.add(id)
      item.children.push(walk(c, depth + 1, n.id))
    }
    return item
  }
  return walk(root, 0, null)
}

export function flattenTree(t: TreeItem): TreeItem[] {
  const out: TreeItem[] = []
  const go = (i: TreeItem) => {
    out.push(i)
    i.children.forEach(go)
  }
  go(t)
  return out
}

// ---------- AI mind map ----------

export interface MindNode {
  title: string
  note: string
  children: MindNode[]
}

/** Defensive parse of the LLM's mind map JSON. Caps depth at 3 levels below root and total children at `max`. */
export function parseMindMap(reply: string, max = 12): { title: string; children: MindNode[] } {
  let text = reply.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  if (fence) text = fence[1].trim()
  if (!text.startsWith('{')) {
    const a = text.indexOf('{')
    const b = text.lastIndexOf('}')
    if (a >= 0 && b > a) text = text.slice(a, b + 1)
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('The AI reply was not valid JSON.')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The AI reply was not a mind map object.')
  const obj = data as Record<string, unknown>
  let count = 0
  const str = (v: unknown, len: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, len) : '')
  const walk = (arr: unknown, depth: number): MindNode[] => {
    if (!Array.isArray(arr) || depth > 3) return []
    const out: MindNode[] = []
    for (const raw of arr) {
      if (count >= max) break
      let title = ''
      let note = ''
      let kids: unknown = []
      if (typeof raw === 'string') title = str(raw, 80)
      else if (raw && typeof raw === 'object') {
        const r = raw as Record<string, unknown>
        title = str(r.title ?? r.name ?? r.label, 80)
        note = typeof r.note === 'string' ? r.note.trim().slice(0, 600) : typeof r.body === 'string' ? r.body.trim().slice(0, 600) : ''
        kids = r.children
      }
      if (!title) continue
      count++
      out.push({ title, note, children: walk(kids, depth + 1) })
    }
    return out
  }
  const children = walk(obj.children, 1)
  if (children.length === 0) throw new Error('The AI mind map had no usable branches.')
  return { title: str(obj.title, 80), children }
}

/** System prompt (shape + rules) and user message (just the topic, so short/offline replies stay on topic). */
export function mindMapPrompt(topic: string, context: string, courseLine: string): { system: string; user: string } {
  const system = [
    `You are a study assistant that builds concise mind maps for a learner of ${courseLine}.`,
    'Reply with ONLY JSON of this shape:',
    '{"title": string, "children": [{"title": string, "note": string, "children": [ ...same shape... ]}]}',
    'Rules: at most 3 levels deep, at most 12 nodes in total, titles under 6 words, each note one or two short sentences a learner can review.',
  ].join('\n')
  const user = `${topic}${context ? `\n\nMy note on it: ${context.slice(0, 1200)}` : ''}`
  return { system, user }
}

export function uniqueTitle(nodes: KnowledgeNode[], base: string): string {
  const taken = new Set(nodes.map((n) => n.title.trim().toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
}

/** Template used when the server has no API key (offline demo): still a useful study scaffold, clearly marked. */
export function offlineMindMap(topic: string): { title: string; children: MindNode[] } {
  const leaf = (title: string, note: string): MindNode => ({ title, note: `[offline demo] ${note}`, children: [] })
  return {
    title: topic,
    children: [
      { title: `${topic}: definition`, note: '[offline demo] Write the idea in one sentence of your own.', children: [leaf(`${topic}: key terms`, 'List the 2–3 words you must know.')] },
      { title: `${topic}: example`, note: '[offline demo] One concrete example you met in a run or class.', children: [leaf(`${topic}: counter-example`, 'When does it NOT apply?')] },
      { title: `${topic}: common mistakes`, note: '[offline demo] What did you get wrong last time?', children: [] },
      { title: `${topic}: review questions`, note: '[offline demo] Ask the AI Class tutor to quiz you on this.', children: [] },
    ],
  }
}
