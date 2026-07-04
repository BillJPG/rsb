// Phase 4 Task 5 (spec F3): the provenance panel. Deliberately a DUMB display component — App.tsx
// is the one place that knows how to resolve a work_id into everything on-screen (a Citation for
// title/doi, a live/reload `sources` card for year, a graph node for the "show in graph" jump), so
// resolution logic stays there and this component just renders whatever `target` it's handed.
//
// F3 AC ("no dead chips"): every field on `target` besides `title` is OPTIONAL — a citation with no
// matching source card / graph node still renders a usable title-only panel here, never a blank or
// broken-looking chip.
import { T } from "./theme";

export interface ProvenanceTarget {
  /** null when the underlying item (e.g. a plain ungrounded web mention) has no work_id at all —
   *  in that case "show in graph" has nothing to jump to, so it's hidden rather than dead. */
  workId: string | null;
  title: string;
  doi: string | null;
  year: number | null;
  url: string | null;
}

export interface ProvenanceProps {
  target: ProvenanceTarget;
  /** Grounded-segment text that cites this work, already resolved by App.tsx across all turns in
   *  the thread (matching each turn's own citation numbering — never assumed global). */
  citedBy: string[];
  onShowInGraph: (workId: string) => void;
  onClose?: () => void;
}

export default function Provenance({ target, citedBy, onShowInGraph, onClose }: ProvenanceProps) {
  return (
    <div
      data-testid="provenance-panel"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        border: "1px solid rgba(255,255,255,0.1)",
        borderRadius: 12,
        padding: "12px 13px",
        background: "rgba(255,255,255,0.02)",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div data-testid="prov-title" style={{ fontSize: 14, fontWeight: 600, lineHeight: 1.35 }}>
            {target.title}
          </div>
          {target.year != null && (
            <div data-testid="prov-year" style={{ fontFamily: T.mono, fontSize: 10.5, color: T.faint }}>
              {target.year}
            </div>
          )}
        </div>
        {onClose && (
          <span
            data-testid="prov-close"
            role="button"
            onClick={onClose}
            style={{ cursor: "pointer", color: T.muted, fontSize: 13, padding: 2 }}
          >
            ✕
          </span>
        )}
      </div>

      {target.doi ? (
        <a
          data-testid="prov-doi-link"
          href={`https://doi.org/${target.doi}`}
          target="_blank"
          rel="noopener noreferrer"
          style={{ fontSize: 12, color: "#8fbce6", textDecoration: "none" }}
        >
          doi:{target.doi} ↗
        </a>
      ) : (
        <div data-testid="prov-no-doi" style={{ fontSize: 12, color: T.faint, fontStyle: "italic" }}>
          no DOI on file
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        <div style={{ fontFamily: T.mono, fontSize: 10, letterSpacing: "0.09em", color: T.faint, textTransform: "uppercase" }}>
          cited by
        </div>
        <div data-testid="prov-cited-by" style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {citedBy.length === 0 ? (
            <div data-testid="prov-cited-by-empty" style={{ fontSize: 12, color: T.faint, fontStyle: "italic" }}>
              not cited in the current answer
            </div>
          ) : (
            citedBy.map((text, i) => (
              <div
                key={i}
                data-testid={`prov-cited-by-item-${i}`}
                style={{ fontSize: 12.5, lineHeight: 1.45, color: "rgba(237,237,239,0.8)" }}
              >
                {text}
              </div>
            ))
          )}
        </div>
      </div>

      {target.workId && (
        <button
          data-testid="prov-show-in-graph"
          onClick={() => onShowInGraph(target.workId as string)}
          style={{
            alignSelf: "flex-start",
            fontSize: 12,
            fontWeight: 500,
            padding: "6px 12px",
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.14)",
            background: "transparent",
            color: T.text,
            cursor: "pointer",
          }}
        >
          show in graph
        </button>
      )}
    </div>
  );
}
