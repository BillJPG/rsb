import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import type { GNode, GraphData } from "./api";
import { domainColor } from "./theme";
import { linkStyle } from "./graphStyle";

// Third-party canvas viz — cast to a loose component so its prop types don't fight strict TS.
// ponytail: this is a leaf; the `any` stops here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const FG = ForceGraph2D as unknown as (props: any) => JSX.Element;

export default function GraphPanel({
  graph,
  onSelect,
}: {
  graph: GraphData;
  onSelect: (n: GNode | null) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [dim, setDim] = useState({ w: 330, h: 340 });

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setDim({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fresh copy each render — react-force-graph mutates link.source/target into node refs in place.
  const data = useMemo(
    () => ({
      nodes: graph.nodes.map((n) => ({ ...n })),
      links: graph.edges.map((e) => ({ ...e })),
    }),
    [graph],
  );

  return (
    <div ref={wrap} style={{ position: "relative", flex: 1, minHeight: 300 }}>
      {graph.nodes.length === 0 ? (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "rgba(237,237,239,0.35)",
            fontSize: 12.5,
            textAlign: "center",
            padding: "0 24px",
          }}
        >
          The graph grows as you ask. Grounded works appear as nodes; a dashed edge marks a
          cross-domain bridge.
        </div>
      ) : (
        <FG
          width={dim.w}
          height={dim.h}
          graphData={data}
          backgroundColor="rgba(0,0,0,0)"
          cooldownTicks={80}
          nodeRelSize={5}
          onNodeClick={(n: GNode) => onSelect(n)}
          onBackgroundClick={() => onSelect(null)}
          linkColor={(l: { kind: string }) => linkStyle(l.kind).color}
          linkWidth={(l: { kind: string }) => linkStyle(l.kind).width}
          linkLineDash={(l: { kind: string }) => linkStyle(l.kind).dash}
          linkDirectionalArrowLength={(l: { kind: string }) => linkStyle(l.kind).arrow}
          linkDirectionalArrowRelPos={1}
          nodeCanvasObject={(node: GNode & { x: number; y: number }, ctx: CanvasRenderingContext2D, scale: number) => {
            const r = node.kind === "topic" ? 6.5 : 5;
            ctx.beginPath();
            ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
            ctx.fillStyle = domainColor(node.domain);
            ctx.fill();
            if (node.kind === "topic") {
              ctx.lineWidth = 1.5 / scale;
              ctx.strokeStyle = "rgba(255,255,255,0.5)";
              ctx.stroke();
            }
            const label = node.label || node.id;
            const text = label.length > 18 ? label.slice(0, 18) + "…" : label;
            ctx.font = `${11 / scale}px 'Hanken Grotesk', sans-serif`;
            ctx.fillStyle = "rgba(237,237,239,0.72)";
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillText(text, node.x, node.y + r + 2 / scale);
          }}
        />
      )}
    </div>
  );
}
