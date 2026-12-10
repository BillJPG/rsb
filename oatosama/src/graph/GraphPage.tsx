import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D from 'react-force-graph-2d'
import type { ForceGraphMethods, LinkObject, NodeObject } from 'react-force-graph-2d'
import { useStore } from '../store/useStore'
import type { CourseId, KnowledgeNode, NodeKind } from '../types'
import NodePanel from './NodePanel'
import { demoSeeds } from './demoMap'
import { COURSE_LABEL, COURSE_RING, KIND_COLOR, KIND_LABEL, buildEdges, degrees, neighbours, uniqueTitle } from './graphModel'
import './graph.css'

interface GNode {
  id: string
  title: string
  kind: NodeKind
  course?: CourseId
  deg: number
  r: number
}
interface GLink {
  kind: 'explicit' | 'wiki'
}
type FGNode = NodeObject<GNode>
type FGLink = LinkObject<GNode, GLink>

const ALL_KINDS: NodeKind[] = ['card', 'note', 'video', 'mindmap']
const radius = (deg: number) => 4 + Math.sqrt(deg) * 2.6
const endId = (v: FGLink['source']) => (typeof v === 'object' && v ? String(v.id) : String(v))

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 600, h: 400 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export default function GraphPage() {
  const nodes = useStore((s) => s.nodes)
  const upsertNode = useStore((s) => s.upsertNode)
  const [course, setCourse] = useState<'all' | CourseId>('all')
  const [kinds, setKinds] = useState<Record<NodeKind, boolean>>({ card: true, note: true, video: true, mindmap: true })
  const [selected, setSelected] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [wrapRef, size] = useSize<HTMLDivElement>()
  const fgRef = useRef<ForceGraphMethods<FGNode, FGLink> | undefined>(undefined)
  const cache = useRef(new Map<string, FGNode>())
  const pendingFocus = useRef<string | null>(null)

  const all = useMemo(() => Object.values(nodes), [nodes])
  const allEdges = useMemo(() => buildEdges(all), [all])
  const allDeg = useMemo(() => degrees(allEdges), [allEdges])

  const visible = useMemo(
    () => all.filter((n) => kinds[n.kind] && (course === 'all' || !n.course || n.course === course)),
    [all, kinds, course],
  )
  const visibleIds = useMemo(() => new Set(visible.map((n) => n.id)), [visible])
  const edges = useMemo(() => allEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)), [allEdges, visibleIds])
  const nbrs = useMemo(() => neighbours(edges), [edges])

  // Structural key: graphData is rebuilt only when something drawn changes, so typing in a body
  // does not reheat the simulation. Node objects are reused so positions survive rebuilds.
  const structKey = useMemo(
    () =>
      visible.map((n) => `${n.id}:${n.kind}:${n.course ?? ''}:${n.title}`).join('\n') +
      '#' +
      edges.map((e) => `${e.source}>${e.target}:${e.kind}`).join(','),
    [visible, edges],
  )
  const graphData = useMemo(() => {
    const deg = degrees(edges)
    const next = new Map<string, FGNode>()
    const gnodes = visible.map((n) => {
      const g: FGNode = cache.current.get(n.id) ?? { id: n.id, title: n.title, kind: n.kind, deg: 0, r: 4 }
      g.title = n.title
      g.kind = n.kind
      g.course = n.course
      g.deg = deg.get(n.id) ?? 0
      g.r = radius(g.deg)
      next.set(n.id, g)
      return g
    })
    cache.current = next
    const glinks: FGLink[] = edges.map((e) => ({ source: e.source, target: e.target, kind: e.kind }))
    return { nodes: gnodes, links: glinks }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structKey])

  const focus = useCallback((id: string, zoom = 2.4) => {
    const g = cache.current.get(id)
    const fg = fgRef.current
    if (!g || !fg || g.x === undefined || g.y === undefined) {
      pendingFocus.current = id
      return
    }
    fg.centerAt(g.x, g.y, 600)
    fg.zoom(zoom, 600)
  }, [])

  const select = useCallback(
    (id: string | null) => {
      setSelected(id)
      if (id) setTimeout(() => focus(id), 60)
    },
    [focus],
  )

  // Drop selection if the node was deleted.
  useEffect(() => {
    if (selected && !nodes[selected]) setSelected(null)
  }, [nodes, selected])

  const highlight = useMemo(() => {
    const centre = hover ?? selected
    if (!centre) return null
    const s = new Set<string>([centre])
    nbrs.get(centre)?.forEach((x) => s.add(x))
    return s
  }, [hover, selected, nbrs])

  const drawNode = useCallback(
    (n: FGNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const x = n.x ?? 0
      const y = n.y ?? 0
      const dim = highlight && !highlight.has(n.id)
      ctx.globalAlpha = dim ? 0.18 : 1
      if (n.id === selected) {
        ctx.beginPath()
        ctx.arc(x, y, n.r + 5, 0, 2 * Math.PI)
        ctx.fillStyle = 'rgba(245,177,76,0.25)'
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(x, y, n.r, 0, 2 * Math.PI)
      ctx.fillStyle = KIND_COLOR[n.kind]
      ctx.fill()
      ctx.lineWidth = n.course ? 2.2 : 1
      ctx.strokeStyle = n.course ? COURSE_RING[n.course] : '#5b5270'
      ctx.stroke()
      if (n.kind === 'mindmap') {
        ctx.beginPath()
        ctx.arc(x, y, n.r * 0.4, 0, 2 * Math.PI)
        ctx.fillStyle = '#14121c'
        ctx.fill()
      }
      const strong = n.id === selected || n.id === hover || (highlight?.has(n.id) ?? false)
      if (scale > 0.9 || strong || n.deg >= 3) {
        const fs = Math.max(11 / scale, 2.2)
        ctx.font = `${strong ? '600 ' : ''}${fs}px system-ui, "Noto Sans JP", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        const label = n.title.length > 32 ? n.title.slice(0, 31) + '…' : n.title
        ctx.lineWidth = 3 / scale
        ctx.strokeStyle = '#14121c'
        ctx.strokeText(label, x, y + n.r + 2)
        ctx.fillStyle = strong ? '#fff' : '#cfc6e6'
        ctx.fillText(label, x, y + n.r + 2)
      }
      ctx.globalAlpha = 1
    },
    [highlight, selected, hover],
  )

  const paintPointer = useCallback((n: FGNode, color: string, ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(n.x ?? 0, n.y ?? 0, n.r + 2, 0, 2 * Math.PI)
    ctx.fill()
  }, [])

  const linkColor = useCallback(
    (l: FGLink) => {
      const a = endId(l.source)
      const b = endId(l.target)
      const centre = hover ?? selected
      if (centre && (a === centre || b === centre)) return '#f5b14c'
      if (highlight) return 'rgba(120,110,150,0.12)'
      return l.kind === 'wiki' ? 'rgba(143,184,255,0.45)' : 'rgba(200,190,230,0.4)'
    },
    [hover, selected, highlight],
  )

  // Create helpers
  const create = (kind: NodeKind) => {
    const base = kind === 'note' ? 'New note' : kind === 'video' ? 'New video' : kind === 'mindmap' ? 'New mind map' : 'New card'
    const id = upsertNode({
      kind,
      title: uniqueTitle(all, base),
      course: course === 'all' ? undefined : course,
      body: '',
      links: selected && kind !== 'mindmap' ? [selected] : [],
    })
    if (!kinds[kind]) setKinds((k) => ({ ...k, [kind]: true }))
    select(id)
  }

  const loadDemo = () => {
    for (const s of demoSeeds()) {
      const prev = useStore.getState().nodes[s.id]
      // keep user edits on re-load; only fill in missing demo nodes
      if (!prev) upsertNode(s)
    }
    setCourse('all')
    setKinds({ card: true, note: true, video: true, mindmap: true })
    setTimeout(() => fgRef.current?.zoomToFit(600, 60), 900)
  }

  const runSearch = (q: string) => {
    const s = q.trim().toLowerCase()
    if (!s) return
    const pool = all
    const hit =
      pool.find((n) => n.title.toLowerCase() === s) ??
      pool.find((n) => n.title.toLowerCase().startsWith(s)) ??
      pool.find((n) => n.title.toLowerCase().includes(s)) ??
      pool.find((n) => n.body.toLowerCase().includes(s))
    if (!hit) return
    if (!visibleIds.has(hit.id)) {
      setCourse('all')
      setKinds((k) => ({ ...k, [hit.kind]: true }))
    }
    select(hit.id)
  }

  // Stats
  const stats = useMemo(() => {
    let top: KnowledgeNode | undefined
    let topDeg = 0
    for (const n of all) {
      const d = allDeg.get(n.id) ?? 0
      if (d > topDeg) {
        topDeg = d
        top = n
      }
    }
    return {
      total: all.length,
      ja: all.filter((n) => n.course === 'ja').length,
      ai: all.filter((n) => n.course === 'ai').length,
      shared: all.filter((n) => !n.course).length,
      edges: allEdges.length,
      top,
      topDeg,
    }
  }, [all, allDeg, allEdges])

  const selNode = selected ? nodes[selected] : undefined

  return (
    <div className="kg">
      <div className="kg-toolbar">
        <div className="kg-group">
          <button onClick={() => create('note')}>+ Note</button>
          <button onClick={() => create('video')}>+ Video</button>
          <button onClick={() => create('mindmap')}>+ Mind map</button>
        </div>
        <div className="kg-group kg-seg" role="group" aria-label="Course filter">
          {(['all', 'ja', 'ai'] as const).map((c) => (
            <button key={c} className={course === c ? 'on' : ''} onClick={() => setCourse(c)}>
              {c === 'all' ? 'All' : c === 'ja' ? '日本語' : 'AI'}
            </button>
          ))}
        </div>
        <div className="kg-group" role="group" aria-label="Kind filter">
          {ALL_KINDS.map((k) => (
            <button
              key={k}
              className={`kg-chip ${kinds[k] ? 'on' : ''}`}
              onClick={() => setKinds((s) => ({ ...s, [k]: !s[k] }))}
              aria-pressed={kinds[k]}
            >
              <span className="kg-dot" style={{ background: KIND_COLOR[k] }} />
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <form
          className="kg-search"
          onSubmit={(e) => {
            e.preventDefault()
            runSearch(query)
          }}
        >
          <input
            list="kg-titles"
            value={query}
            placeholder="Search & focus…"
            onChange={(e) => {
              setQuery(e.target.value)
              if (all.some((n) => n.title === e.target.value)) runSearch(e.target.value)
            }}
            aria-label="Search nodes"
          />
          <datalist id="kg-titles">
            {all.map((n) => (
              <option key={n.id} value={n.title} />
            ))}
          </datalist>
        </form>
      </div>

      <div className="kg-stats">
        <span>
          <b>{stats.total}</b> nodes
        </span>
        <span>
          <b>{stats.edges}</b> links
        </span>
        <span>
          <i className="kg-ring" style={{ borderColor: COURSE_RING.ja }} /> {COURSE_LABEL.ja} <b>{stats.ja}</b>
        </span>
        <span>
          <i className="kg-ring" style={{ borderColor: COURSE_RING.ai }} /> {COURSE_LABEL.ai} <b>{stats.ai}</b>
        </span>
        {stats.shared > 0 && (
          <span>
            Shared <b>{stats.shared}</b>
          </span>
        )}
        {stats.top && (
          <span>
            Most connected:{' '}
            <button className="kg-linkbtn" onClick={() => select(stats.top!.id)}>
              {stats.top.title}
            </button>{' '}
            ({stats.topDeg})
          </span>
        )}
      </div>

      <div className={`kg-main ${selNode ? 'with-panel' : ''}`}>
        <div className="kg-canvas" ref={wrapRef}>
          {all.length > 0 && (
            <ForceGraph2D<GNode, GLink>
              ref={fgRef}
              width={size.w}
              height={size.h}
              graphData={graphData}
              backgroundColor="#14121c"
              nodeId="id"
              nodeLabel={(n) => `${n.title} · ${n.kind}${n.course ? ' · ' + COURSE_LABEL[n.course] : ''}`}
              nodeCanvasObject={drawNode}
              nodePointerAreaPaint={paintPointer}
              linkColor={linkColor}
              linkWidth={(l) => {
                const c = hover ?? selected
                return c && (endId(l.source) === c || endId(l.target) === c) ? 2 : 1
              }}
              linkLineDash={(l) => (l.kind === 'wiki' ? [3, 2] : null)}
              onNodeHover={(n) => setHover(n ? String(n.id) : null)}
              onNodeClick={(n) => setSelected(String(n.id))}
              onBackgroundClick={() => setSelected(null)}
              onEngineTick={() => {
                const id = pendingFocus.current
                const g = id ? cache.current.get(id) : undefined
                if (id && g && g.x !== undefined && g.y !== undefined) {
                  pendingFocus.current = null
                  focus(id)
                }
              }}
              autoPauseRedraw={false}
              cooldownTicks={200}
              d3VelocityDecay={0.3}
            />
          )}
          {all.length === 0 && (
            <div className="kg-empty">
              <h2>Your Knowledge Map is empty</h2>
              <p>
                Every card you cast correctly in <b>Play</b> unlocks a card node here. Notes you save in <b>AI Class</b> appear too.
                Link ideas with <code>[[double brackets]]</code> and watch your map grow.
              </p>
              <div className="kg-row">
                <button className="kg-primary" onClick={() => create('note')}>
                  Add your first note
                </button>
                <button onClick={loadDemo}>Load demo map</button>
              </div>
            </div>
          )}
          {all.length > 0 && visible.length === 0 && <div className="kg-hint">No nodes match these filters.</div>}
          {all.length > 0 && (
            <div className="kg-legend">
              {ALL_KINDS.map((k) => (
                <span key={k}>
                  <span className="kg-dot" style={{ background: KIND_COLOR[k] }} /> {k}
                </span>
              ))}
              <span>
                <i className="kg-ring" style={{ borderColor: COURSE_RING.ja }} /> ja
              </span>
              <span>
                <i className="kg-ring" style={{ borderColor: COURSE_RING.ai }} /> ai
              </span>
              <span>┄ wikilink</span>
              <button className="kg-linkbtn" onClick={loadDemo} title="Adds any missing demo nodes">
                Load demo map
              </button>
              <button className="kg-linkbtn" onClick={() => fgRef.current?.zoomToFit(500, 60)}>
                Fit
              </button>
            </div>
          )}
        </div>
        {selNode && <NodePanel key={selNode.id} node={selNode} edges={allEdges} onSelect={select} onClose={() => setSelected(null)} />}
      </div>
    </div>
  )
}
