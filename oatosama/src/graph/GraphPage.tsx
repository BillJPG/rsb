import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D from 'react-force-graph-2d'
import type { ForceGraphMethods, LinkObject, NodeObject } from 'react-force-graph-2d'
import { useStore } from '../store/useStore'
import type { CourseId, KnowledgeNode, NodeKind } from '../types'
import { PAL } from '../art/palette'
import NodePanel from './NodePanel'
import { demoSeeds } from './demoMap'
import { COURSE_LABEL, KIND_LABEL, buildEdges, degrees, neighbours, uniqueTitle } from './graphModel'
import CoachTips, { type Tip } from '../coach/CoachTips'
import { sfx } from '../audio'
import './graph.css'

const GRAPH_TIPS: Tip[] = [
  { targets: ['kg-demo'], title: 'Your Knowledge Map', text: 'Spells you land twice in a Play run appear here by themselves. To look around now, press **Load demo map**.' },
  { targets: ['kg-canvas'], title: 'Open a node', text: 'Click a node to open it. Write notes in markdown and link ideas with **[[double brackets]]**: a link to a missing note creates it.' },
  { targets: ['kg-ai', 'kg-canvas'], title: 'Grow it with AI', text: 'In an open node, **✨ Generate with AI** turns the topic into a mind map linked to it.' },
]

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

// Pixel palette for the map (subset of src/art palette). Kind = fill + shape, course = outer frame.
const PX = PAL
const PX_KIND: Record<NodeKind, string> = { card: PAL.amb2, note: PAL.paper, video: PAL.grn1, mindmap: PAL.vio1 }
const PX_RING: Record<CourseId, string> = { ja: PAL.red2, ai: PAL.tea2 }
const PX_FONT = "'DotGothic16', 'Noto Sans JP', monospace"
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
  /** Label boxes already drawn this frame (device px), so later labels that would overlap are skipped. */
  const labelBoxes = useRef<Array<[number, number, number, number]>>([])
  /** Set by Load demo: fit the view once the layout has settled. */
  const fitOnStop = useRef(false)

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

  /**
   * Pixel nodes: drawn in device pixels on an integer grid (snapped), so edges stay hard at every zoom.
   * Shape = kind (square: card/note, diamond: video/mind map), outer frame = course, 1px ink outline.
   */
  const drawNode = useCallback(
    (n: FGNode, ctx: CanvasRenderingContext2D, scale: number) => {
      const t = ctx.getTransform()
      const dpr = t.a / Math.max(scale, 1e-6)
      const p = Math.max(1, Math.round(dpr)) // one "pixel" of the node art in device px
      const sx = Math.round(t.a * (n.x ?? 0) + t.e)
      const sy = Math.round(t.d * (n.y ?? 0) + t.f)
      const k = Math.max(3, Math.round((n.r * t.a) / p)) // half-size in art pixels
      const dim = highlight && !highlight.has(n.id)
      const strong = n.id === selected || n.id === hover || (highlight?.has(n.id) ?? false)
      const ring = n.course ? PX_RING[n.course] : PX.ink4
      const fill = PX_KIND[n.kind]
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.imageSmoothingEnabled = false
      ctx.globalAlpha = dim ? 0.2 : 1
      const sq = (h: number, c: string) => {
        ctx.fillStyle = c
        ctx.fillRect(sx - h * p, sy - h * p, (2 * h + 1) * p, (2 * h + 1) * p)
      }
      const dia = (h: number, c: string) => {
        ctx.fillStyle = c
        for (let i = -h; i <= h; i++) {
          const w = h - Math.abs(i)
          ctx.fillRect(sx - w * p, sy + i * p, (2 * w + 1) * p, p)
        }
      }
      const diamond = n.kind === 'video' || n.kind === 'mindmap'
      const shape = diamond ? dia : sq
      const kk = diamond ? k + 2 : k
      // drop shadow, course frame, ink outline, fill
      ctx.fillStyle = PX.ink0
      if (diamond) {
        ctx.save()
        ctx.translate(2 * p, 2 * p)
        dia(kk + 3, PX.ink0)
        ctx.restore()
      } else ctx.fillRect(sx - (kk + 3) * p + 2 * p, sy - (kk + 3) * p + 2 * p, (2 * kk + 7) * p, (2 * kk + 7) * p)
      shape(kk + 3, PX.ink0)
      shape(kk + 2, ring)
      shape(kk, PX.ink0)
      shape(kk - 1, fill)
      // top-left light pixel run (light from the top-left, like the sprites)
      ctx.fillStyle = PX.bone
      if (diamond) ctx.fillRect(sx - p, sy - (kk - 2) * p, p * 2, p)
      else ctx.fillRect(sx - (kk - 2) * p, sy - (kk - 2) * p, Math.max(1, kk - 1) * p, p)
      if (n.kind === 'mindmap') dia(Math.max(1, Math.floor(kk / 3)), PX.ink1)
      if (n.kind === 'note') {
        ctx.fillStyle = PX.ink3
        for (let j = -1; j <= 1; j++) ctx.fillRect(sx - (kk - 3) * p, sy + j * 2 * p, Math.max(1, 2 * kk - 5) * p, p)
      }
      if (n.kind === 'video') {
        ctx.fillStyle = PX.ink0
        for (let i = -2; i <= 2; i++) ctx.fillRect(sx - p, sy + i * p, (3 - Math.abs(i)) * p, p)
      }
      // selection: blocky corner brackets
      if (n.id === selected) {
        const o = (kk + 6) * p
        const L = 5 * p
        ctx.fillStyle = PX.amb2
        for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          const cx = sx + dx * o
          const cy = sy + dy * o
          ctx.fillRect(dx < 0 ? cx : cx - L, dy < 0 ? cy : cy - 2 * p, L, 2 * p)
          ctx.fillRect(dx < 0 ? cx : cx - 2 * p, dy < 0 ? cy : cy - L, 2 * p, L)
        }
      }
      // labels show from a lower zoom now that overlapping ones are skipped (see labelBoxes)
      if (scale > 0.5 || strong || n.deg >= 3) {
        const fs = Math.round(14 * dpr)
        ctx.font = `${fs}px ${PX_FONT}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        const label = n.title.length > 32 ? n.title.slice(0, 31) + '…' : n.title
        const ty = sy + (kk + 5) * p
        // greedy de-overlap: skip a label whose box hits one already drawn (hovered/selected ones always draw)
        const lw = ctx.measureText(label).width + 4 * p
        const box: [number, number, number, number] = [sx - lw / 2, ty - p, sx + lw / 2, ty + fs + 3 * p]
        const hits = labelBoxes.current.some(([a, b, c, d]) => box[0] < c && box[2] > a && box[1] < d && box[3] > b)
        if (hits && !strong) {
          ctx.restore()
          return
        }
        labelBoxes.current.push(box)
        // hard 1px ink outline: stamp the text at the 8 neighbours instead of a soft stroke
        ctx.fillStyle = PX.ink0
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]] as const) ctx.fillText(label, sx + dx * p, ty + dy * p)
        ctx.fillText(label, sx + 2 * p, ty + 2 * p)
        ctx.fillStyle = strong ? PX.bone : PX.paper
        ctx.fillText(label, sx, ty)
      }
      ctx.restore()
    },
    [highlight, selected, hover],
  )

  const paintPointer = useCallback((n: FGNode, color: string, ctx: CanvasRenderingContext2D) => {
    const r = n.r + 3
    ctx.fillStyle = color
    ctx.fillRect((n.x ?? 0) - r, (n.y ?? 0) - r, r * 2, r * 2)
  }, [])

  const linkColor = useCallback(
    (l: FGLink) => {
      const a = endId(l.source)
      const b = endId(l.target)
      const centre = hover ?? selected
      if (centre && (a === centre || b === centre)) return PX.amb1
      if (highlight) return 'rgba(91,80,128,0.25)'
      return l.kind === 'wiki' ? PX.tea1 : PX.ink4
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
    sfx('node')
    if (!kinds[kind]) setKinds((k) => ({ ...k, [kind]: true }))
    select(id)
  }

  const loadDemo = () => {
    let added = 0
    for (const s of demoSeeds()) {
      const prev = useStore.getState().nodes[s.id]
      // keep user edits on re-load; only fill in missing demo nodes
      if (!prev) {
        upsertNode(s)
        added++
      }
    }
    if (added) sfx('node')
    setCourse('all')
    setKinds({ card: true, note: true, video: true, mindmap: true })
    fitOnStop.current = true
    setTimeout(() => fgRef.current?.zoomToFit(600, 60), 900)
  }

  // More room between nodes than the d3 defaults, so titles have space (Obsidian-like spread).
  useEffect(() => {
    const fg = fgRef.current
    if (!fg) return
    const link = fg.d3Force('link') as { distance?: (d: number) => unknown } | undefined
    link?.distance?.(70)
    const charge = fg.d3Force('charge') as { strength?: (s: number) => unknown } | undefined
    charge?.strength?.(-220)
    fg.d3ReheatSimulation()
  }, [graphData])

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
          <CoachTips tipKey="graph" tips={GRAPH_TIPS} label="Knowledge Map" />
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
              <span className={`kg-dot kg-dot--${k}`} />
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
          <i className="kg-ring kg-ring--ja" /> {COURSE_LABEL.ja} <b>{stats.ja}</b>
        </span>
        <span>
          <i className="kg-ring kg-ring--ai" /> {COURSE_LABEL.ai} <b>{stats.ai}</b>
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
        <div className="kg-stage">
          <div className="kg-canvas" ref={wrapRef} data-tutorial="kg-canvas">
            {all.length > 0 && (
              <ForceGraph2D<GNode, GLink>
                ref={fgRef}
                width={size.w}
                height={size.h}
                graphData={graphData}
                backgroundColor="rgba(0,0,0,0)"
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
                onRenderFramePre={() => {
                  labelBoxes.current = []
                }}
                onEngineStop={() => {
                  if (fitOnStop.current) {
                    fitOnStop.current = false
                    fgRef.current?.zoomToFit(500, 60)
                  }
                }}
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
                  <button onClick={loadDemo} data-tutorial="kg-demo">
                    Load demo map
                  </button>
                </div>
              </div>
            )}
            {all.length > 0 && visible.length === 0 && <div className="kg-hint">No nodes match these filters.</div>}
          </div>
          {all.length > 0 && (
            <div className="kg-legend">
              {ALL_KINDS.map((k) => (
                <span key={k}>
                  <span className={`kg-dot kg-dot--${k}`} /> {k}
                </span>
              ))}
              <span>
                <i className="kg-ring kg-ring--ja" /> ja
              </span>
              <span>
                <i className="kg-ring kg-ring--ai" /> ai
              </span>
              <span>┄ wikilink</span>
              <button className="kg-linkbtn" onClick={loadDemo} title="Adds any missing demo nodes" data-tutorial="kg-demo">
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
