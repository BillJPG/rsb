import { useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import { useStore } from '../store/useStore'
import { chat } from '../lib/api'
import { sfx } from '../audio'
import type { CourseId, KnowledgeNode, NodeKind } from '../types'
import {
  COURSE_LABEL,
  WIKI_HREF,
  buildTree,
  findByTitle,
  flattenTree,
  mindMapPrompt,
  offlineMindMap,
  parseMindMap,
  parseVideoUrl,
  parseWikilinks,
  uniqueTitle,
  wikilinksToMarkdown,
  type Edge,
  type MindNode,
  type TreeItem,
} from './graphModel'

interface Props {
  node: KnowledgeNode
  edges: Edge[]
  onSelect: (id: string) => void
  onClose: () => void
}

const KINDS: NodeKind[] = ['note', 'video', 'mindmap', 'card']

/** Remove one explicit edge a→b. */
const unlink = (a: string, b: string) => useStore.getState().unlinkNodes(a, b)

/** Select an existing node by title, or create a note with that title. Returns the id. */
export function openOrCreateByTitle(title: string, course?: CourseId): string {
  const s = useStore.getState()
  const hit = findByTitle(Object.values(s.nodes), title)
  if (hit) return hit.id
  sfx('node')
  return s.upsertNode({ kind: 'note', title: title.trim(), course, body: '', links: [] })
}

export default function NodePanel({ node, edges, onSelect, onClose }: Props) {
  const nodes = useStore((s) => s.nodes)
  const jlptLevel = useStore((s) => s.jlptLevel)
  const upsertNode = useStore((s) => s.upsertNode)
  const linkNodes = useStore((s) => s.linkNodes)
  const deleteNode = useStore((s) => s.deleteNode)
  const [mode, setMode] = useState<'edit' | 'preview'>(node.body.trim() ? 'preview' : 'edit')
  const [linkTarget, setLinkTarget] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiMsg, setAiMsg] = useState<{ kind: 'ok' | 'err'; text: string; open?: string } | null>(null)

  const all = useMemo(() => Object.values(nodes), [nodes])
  const patch = (p: Partial<KnowledgeNode>) => upsertNode({ id: node.id, title: node.title, kind: node.kind, ...p })

  const wikiTitles = useMemo(() => parseWikilinks(node.body), [node.body])
  const missing = wikiTitles.filter((t) => !findByTitle(all, t))

  const connected = useMemo(() => {
    const out: { id: string; explicitOut: boolean }[] = []
    for (const e of edges) {
      const other = e.source === node.id ? e.target : e.target === node.id ? e.source : null
      if (other && nodes[other]) out.push({ id: other, explicitOut: node.links.includes(other) })
    }
    return out.sort((a, b) => nodes[a.id].title.localeCompare(nodes[b.id].title))
  }, [edges, node.id, node.links, nodes])

  const linkable = useMemo(
    () => all.filter((n) => n.id !== node.id && !node.links.includes(n.id)).sort((a, b) => a.title.localeCompare(b.title)),
    [all, node.id, node.links],
  )

  const video = node.videoUrl ? parseVideoUrl(node.videoUrl) : null

  const mdComponents: Components = {
    a: ({ href, children }) => {
      if (href?.startsWith(WIKI_HREF)) {
        let title = ''
        try {
          title = decodeURIComponent(href.slice(WIKI_HREF.length))
        } catch {
          title = href.slice(WIKI_HREF.length)
        }
        const exists = !!findByTitle(all, title)
        return (
          <a
            href={href}
            className={exists ? 'wikilink' : 'wikilink missing'}
            title={exists ? `Open “${title}”` : `Create “${title}”`}
            onClick={(e) => {
              e.preventDefault()
              onSelect(openOrCreateByTitle(title, node.course))
            }}
          >
            {children}
          </a>
        )
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      )
    },
  }

  async function generate() {
    setAiBusy(true)
    setAiMsg(null)
    try {
      const course: CourseId = node.course ?? 'ai'
      const courseLine = course === 'ja' ? `Japanese at JLPT ${jlptLevel} level (write Japanese terms in Japanese, notes in English)` : 'Foundations of AI (university intro course)'
      const ctx = node.body.replace(/\s+/g, ' ').trim()
      const prompt = mindMapPrompt(node.title, ctx, courseLine)
      const res = await chat(
        [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        { json: true },
      )
      const map = res.offline ? offlineMindMap(node.title) : parseMindMap(res.reply)
      const s = useStore.getState()
      let rootId = node.id
      if (node.kind !== 'mindmap') {
        const title = uniqueTitle(Object.values(s.nodes), `Mind map: ${node.title}`)
        rootId = s.upsertNode({ kind: 'mindmap', course, title, body: `AI-generated mind map about [[${node.title}]].`, links: [] })
        s.linkNodes(node.id, rootId)
      }
      let created = 0
      const place = (parentId: string, items: MindNode[]) => {
        for (const it of items) {
          const st = useStore.getState()
          const existing = findByTitle(Object.values(st.nodes), it.title)
          const id =
            existing && existing.id !== parentId
              ? existing.id
              : (created++, st.upsertNode({ kind: 'note', course, title: existing ? uniqueTitle(Object.values(st.nodes), it.title) : it.title, body: it.note, links: [] }))
          st.linkNodes(parentId, id)
          place(id, it.children)
        }
      }
      place(rootId, map.children)
      if (created > 0 || rootId !== node.id) sfx('node')
      setAiMsg({
        kind: 'ok',
        text: `Added ${created} new node${created === 1 ? '' : 's'}${res.offline ? ' (offline demo reply: set OPENROUTER_API_KEY on the server for real AI)' : ` with ${res.model}`}.`,
        open: rootId !== node.id ? rootId : undefined,
      })
    } catch (e) {
      setAiMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setAiBusy(false)
    }
  }

  function remove() {
    if (!window.confirm(`Delete “${node.title}”? Links to it will be removed.`)) return
    deleteNode(node.id)
    onClose()
  }

  return (
    <aside className="kg-panel" aria-label="Node editor">
      <div className="kg-panel-head">
        <span className={`kg-dot kg-dot--${node.kind}`} />
        <select value={node.kind} onChange={(e) => patch({ kind: e.target.value as NodeKind })} aria-label="Kind">
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <select
          value={node.course ?? ''}
          onChange={(e) => patch({ course: (e.target.value || undefined) as CourseId | undefined })}
          aria-label="Course"
        >
          <option value="">no course</option>
          <option value="ja">{COURSE_LABEL.ja}</option>
          <option value="ai">{COURSE_LABEL.ai}</option>
        </select>
        <button className="kg-icon" onClick={onClose} title="Close">
          ✕
        </button>
      </div>

      <input className="kg-title" value={node.title} onChange={(e) => patch({ title: e.target.value })} aria-label="Title" />

      <div className="kg-tabs">
        <button className={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')}>
          Edit
        </button>
        <button className={mode === 'preview' ? 'on' : ''} onClick={() => setMode('preview')}>
          Preview
        </button>
      </div>
      {mode === 'edit' ? (
        <textarea
          className="kg-body"
          value={node.body}
          onChange={(e) => patch({ body: e.target.value })}
          placeholder="Markdown. Link ideas with [[Another note]]."
          aria-label="Body"
        />
      ) : (
        <div className="kg-md">
          {node.body.trim() ? (
            <ReactMarkdown components={mdComponents}>{wikilinksToMarkdown(node.body)}</ReactMarkdown>
          ) : (
            <p className="kg-muted">Empty. Switch to Edit to write.</p>
          )}
        </div>
      )}
      {missing.length > 0 && (
        <div className="kg-missing">
          {missing.map((t) => (
            <button key={t} onClick={() => onSelect(openOrCreateByTitle(t, node.course))}>
              + Create node “{t}”
            </button>
          ))}
        </div>
      )}

      <label className="kg-label">
        Video URL <span className="kg-muted">(YouTube / Vimeo embed)</span>
        <input
          value={node.videoUrl ?? ''}
          onChange={(e) => patch({ videoUrl: e.target.value || undefined })}
          placeholder="https://www.youtube.com/watch?v=…"
          aria-label="Video URL"
        />
      </label>
      {video && (video.type === 'youtube' || video.type === 'vimeo') && (
        <div className="kg-video">
          <iframe
            src={video.embed}
            title={`${node.title} video`}
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          />
        </div>
      )}
      {video?.type === 'link' && (
        <p className="kg-small">
          Not an embeddable video:{' '}
          <a href={video.href} target="_blank" rel="noopener noreferrer">
            {video.href}
          </a>
        </p>
      )}
      {video?.type === 'invalid' && <p className="kg-small kg-err">That does not look like an http(s) URL.</p>}

      {node.kind === 'mindmap' && <MindMapOutline root={node} onSelect={onSelect} />}

      <div className="kg-ai" data-tutorial="kg-ai">
        <button className="kg-primary" onClick={generate} disabled={aiBusy}>
          {aiBusy ? (
            <>
              <span className="kg-spinner" /> Generating…
            </>
          ) : (
            '✨ Generate with AI'
          )}
        </button>
        <span className="kg-muted kg-small">AI mind map about this topic</span>
        {aiMsg && (
          <p className={`kg-small ${aiMsg.kind === 'err' ? 'kg-err' : 'kg-ok'}`}>
            {aiMsg.text}{' '}
            {aiMsg.open && nodes[aiMsg.open] && (
              <button className="kg-linkbtn" onClick={() => onSelect(aiMsg.open!)}>
                Open mind map →
              </button>
            )}
          </p>
        )}
      </div>

      <div className="kg-section">
        <h4>Connections ({connected.length})</h4>
        <ul className="kg-conns">
          {connected.map((c) => (
            <li key={c.id}>
              <span className={`kg-dot kg-dot--${nodes[c.id].kind}`} />
              <button className="kg-linkbtn" onClick={() => onSelect(c.id)}>
                {nodes[c.id].title}
              </button>
              {c.explicitOut && (
                <button className="kg-icon" title="Remove link" onClick={() => unlink(node.id, c.id)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="kg-row">
          <select value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)} aria-label="Link to">
            <option value="">Link to…</option>
            {linkable.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
          <button
            disabled={!linkTarget}
            onClick={() => {
              linkNodes(node.id, linkTarget)
              setLinkTarget('')
            }}
          >
            Link
          </button>
        </div>
      </div>

      <div className="kg-foot">
        <span className="kg-muted kg-small">Updated {new Date(node.updatedAt).toLocaleString()}</span>
        <button className="kg-danger" onClick={remove}>
          Delete
        </button>
      </div>
    </aside>
  )
}

function MindMapOutline({ root, onSelect }: { root: KnowledgeNode; onSelect: (id: string) => void }) {
  const nodes = useStore((s) => s.nodes)
  const tree = useMemo(() => buildTree(root, nodes), [root, nodes])
  const items = flattenTree(tree)

  const addChild = (parentId: string) => {
    const s = useStore.getState()
    const id = s.upsertNode({ kind: 'note', course: root.course, title: uniqueTitle(Object.values(s.nodes), 'New idea'), body: '', links: [] })
    s.linkNodes(parentId, id)
  }
  const rename = (n: KnowledgeNode, title: string) => useStore.getState().upsertNode({ id: n.id, title, kind: n.kind })
  const siblingsOf = (it: TreeItem) => items.find((x) => x.node.id === it.parentId)?.children ?? []
  const indent = (it: TreeItem) => {
    const sibs = siblingsOf(it)
    const i = sibs.findIndex((x) => x.node.id === it.node.id)
    if (i <= 0 || !it.parentId) return
    unlink(it.parentId, it.node.id)
    useStore.getState().linkNodes(sibs[i - 1].node.id, it.node.id)
  }
  const outdent = (it: TreeItem) => {
    const parent = items.find((x) => x.node.id === it.parentId)
    if (!parent?.parentId) return
    unlink(parent.node.id, it.node.id)
    useStore.getState().linkNodes(parent.parentId, it.node.id)
  }

  return (
    <div className="kg-section kg-outline">
      <h4>Mind map outline</h4>
      <ul>
        {items.map((it) => {
          const sibIdx = it.parentId ? siblingsOf(it).findIndex((x) => x.node.id === it.node.id) : -1
          return (
            <li key={it.node.id} style={{ paddingLeft: `${it.depth * 14}px` }}>
              <span className={`kg-dot kg-dot--${it.node.kind}`} />
              {it.depth === 0 ? (
                <strong className="kg-outline-root">{it.node.title}</strong>
              ) : (
                <input value={it.node.title} onChange={(e) => rename(it.node, e.target.value)} aria-label="Branch title" />
              )}
              {it.depth > 0 && (
                <button className="kg-icon" title="Open" onClick={() => onSelect(it.node.id)}>
                  ↗
                </button>
              )}
              <button className="kg-icon" title="Add child" onClick={() => addChild(it.node.id)}>
                ＋
              </button>
              {it.depth > 0 && (
                <>
                  <button className="kg-icon" title="Indent (make child of the branch above)" disabled={sibIdx <= 0} onClick={() => indent(it)}>
                    →
                  </button>
                  <button className="kg-icon" title="Outdent" disabled={it.depth < 2} onClick={() => outdent(it)}>
                    ←
                  </button>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {items.length === 1 && <p className="kg-muted kg-small">No branches yet: press ＋ or ✨ Generate with AI.</p>}
    </div>
  )
}
