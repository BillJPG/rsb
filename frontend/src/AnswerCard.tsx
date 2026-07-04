// Phase 4 Task 3 (spec F2): the seven-zone answer card.
//
// Zone order (strict, per RSB_full_system_build_spec_v2.md F2):
//   1. stage line          2. sources row        3. grounded answer
//   4. bridge / bridge_note / Fix-A opt-in        5. mode termination
//   6. related follow-ups  7. footer (copy + regenerate)
//
// Renderer-integrity ACs enforced here:
//   - a `[n]` marker whose n is NOT in payload.citations is dropped from display (regex-split at
//     render, console.warn) — the surrounding sentence text is kept.
//   - ungrounded / bridge text NEVER renders a `[n]` marker, unconditionally, even if the number
//     would otherwise resolve — those markers are literal LLM leakage, not real citations there.
//
// `payload` is a Partial<TurnPayload> because it is fed progressively during a live SSE stream —
// every field access below must tolerate `undefined`.
import { useState, type CSSProperties, type ReactNode } from "react";
import { sendFeedback, type Bridge, type Citation, type SourceCard, type SurfacedIn, type TurnPayload } from "./api";
import { PERSONAS, T, domainColor } from "./theme";

type Mode = "john" | "joe";

export interface AnswerCardProps {
  payload: Partial<TurnPayload>;
  /** Live `sources` SSE cards. Falls back to deriving OpenAlex-only cards from `payload.citations`
   *  when absent (e.g. thread reload doesn't replay the sources event — Task 5 territory). */
  sources?: SourceCard[];
  streaming: boolean;
  stageHistory: { stage: string; label: string }[];
  liveTokens: string;
  onSubmitQuery: (q: string) => void;
  onOptInAnalogy: () => void;
  /** Stub this task — Task 4 wires the actual regenerate-in-other-mode call. */
  onRegenerate?: () => void;
}

// A local, never-red tint reserved for the bridge block — deliberately NOT derived from either
// persona's accent (Joe's #e8724a reads as orange-red, which the AC explicitly forbids here).
const BRIDGE_TINT = { bg: "rgba(201,166,255,0.08)", border: "rgba(201,166,255,0.32)", text: "#c9a6ff" };

const MONO_LABEL: CSSProperties = {
  fontFamily: T.mono,
  fontSize: 10,
  letterSpacing: "0.09em",
  color: T.faint,
  textTransform: "uppercase",
};

/** Strip every `[digits]` marker unconditionally — used for ungrounded and bridge text, which
 *  must never display a citation-shaped marker regardless of whether the number is valid. */
function stripMarkersUnconditional(text: string): string {
  return text.replace(/\[\d+\]/g, "").replace(/[ \t]{2,}/g, " ").trim();
}

/** Render grounded prose with `[n]` markers turned into superscript chips — except an orphan
 *  marker (n not present in `citations`), which is dropped (with a console.warn) while the rest
 *  of the sentence is kept intact. */
function renderMarkedText(text: string, citations: Citation[]): ReactNode[] {
  const byN = new Map(citations.map((c) => [c.n, c] as const));
  const parts = text.split(/\[(\d+)\]/g);
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const n = Number(part);
      const c = byN.get(n);
      if (!c) {
        console.warn(`AnswerCard: dropping orphan citation marker [${n}] — not present in citations`);
        return;
      }
      out.push(
        <sup
          key={`c${i}`}
          data-testid={`cite-chip-${n}`}
          title={c.title}
          style={{
            fontFamily: T.mono,
            fontSize: 10,
            color: T.grounded,
            border: `1px solid rgba(91,214,160,0.4)`,
            borderRadius: 4,
            padding: "0 3px",
            marginLeft: 2,
            cursor: "default",
          }}
        >
          {n}
        </sup>,
      );
      return;
    }
    if (part) out.push(<span key={`t${i}`}>{part}</span>);
  });
  return out;
}

function resolveTitle(workId: string, citations: Citation[], sources?: SourceCard[]): string {
  const c = citations.find((x) => x.work_id === workId);
  if (c) return c.title;
  const s = sources?.find((x) => x.work_id === workId);
  if (s?.title) return s.title;
  return workId;
}

/* ── Zone 1: stage line ──────────────────────────────────────────────────────────────────────── */

function StageZone({
  streaming,
  stageHistory,
  payload,
}: {
  streaming: boolean;
  stageHistory: { stage: string; label: string }[];
  payload: Partial<TurnPayload>;
}) {
  const [expanded, setExpanded] = useState(false);
  const last = stageHistory[stageHistory.length - 1];
  const laneTxt = payload.lane ? `lane ${payload.lane}` : null;
  const schemaTag = payload.extraction?.schema_tag;
  const summary = streaming
    ? last?.label ?? "starting…"
    : ["answered", laneTxt, schemaTag].filter(Boolean).join(" · ");

  return (
    <div data-testid="az-stage">
      <div
        onClick={() => setExpanded((e) => !e)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          cursor: "pointer",
          color: T.muted,
          fontFamily: T.mono,
          fontSize: 11,
        }}
      >
        {streaming && (
          <span
            data-testid="stage-spinner"
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: T.grounded,
              animation: "rsbpulse 1s ease-in-out infinite",
            }}
          />
        )}
        <span>{summary}</span>
        <span style={{ color: T.faint }}>{expanded ? "▲" : "▾"}</span>
      </div>
      {expanded && (
        <div data-testid="stage-history" style={{ paddingTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>
          {stageHistory.length === 0 && <div style={{ fontSize: 11, color: T.faint }}>no stage trace yet</div>}
          {stageHistory.map((s, i) => (
            <div key={i} style={{ fontSize: 11, color: T.faint, fontFamily: T.mono }}>
              {s.stage} · {s.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Zone 2: sources row ─────────────────────────────────────────────────────────────────────── */

function SourcesZone({ sources, citations }: { sources?: SourceCard[]; citations: Citation[] }) {
  const cards: SourceCard[] =
    sources && sources.length > 0
      ? sources
      : citations.map((c) => ({
          n: c.n,
          work_id: c.work_id,
          title: c.title,
          url: c.doi ? `https://doi.org/${c.doi}` : null,
          domain: null,
          source: "openalex",
        }));

  return (
    <div data-testid="az-sources" style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 2 }}>
      {cards.length === 0 && (
        <div style={{ fontSize: 12, color: T.faint, fontStyle: "italic" }}>sources will appear as retrieval completes</div>
      )}
      {cards.map((c, i) => {
        const isWeb = c.source === "web" || !c.work_id;
        // `conditioning` isn't on the wire type today (backend drops it before emit — see api.ts
        // Task 2 notes); this reads it defensively so the `far` chip lights up the moment it is.
        const conditioning = (c as SourceCard & { conditioning?: string }).conditioning;
        return (
          <a
            key={i}
            href={c.url || undefined}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              flex: "none",
              display: "flex",
              flexDirection: "column",
              gap: 4,
              minWidth: 140,
              maxWidth: 200,
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid rgba(255,255,255,0.1)",
              background: "rgba(255,255,255,0.02)",
              textDecoration: "none",
              color: "inherit",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {isWeb ? (
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: domainColor(c.domain || undefined) }} />
              ) : (
                <span style={{ fontFamily: T.mono, fontSize: 9, color: "#8fbce6" }}>DOI</span>
              )}
              {conditioning === "frame" && (
                <span
                  data-testid="far-chip"
                  style={{ ...MONO_LABEL, fontSize: 8, border: "1px solid rgba(255,255,255,0.18)", borderRadius: 4, padding: "1px 4px" }}
                >
                  far
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {isWeb ? c.domain || "web" : c.title || c.work_id || "untitled"}
            </div>
          </a>
        );
      })}
    </div>
  );
}

/* ── Zone 3: grounded answer (+ ungrounded honesty split) ───────────────────────────────────── */

function GroundedZone({
  payload,
  streaming,
  liveTokens,
}: {
  payload: Partial<TurnPayload>;
  streaming: boolean;
  liveTokens: string;
}) {
  const segments = payload.grounded ?? [];
  const citations = payload.citations ?? [];
  const ungrounded = payload.ungrounded ?? [];
  const mode = payload.mode as Mode | undefined;

  return (
    <div data-testid="az-grounded" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {segments.length > 0 ? (
        segments.map((seg, i) => (
          <p key={i} style={{ fontSize: 15.5, lineHeight: 1.55, color: T.text, margin: 0 }}>
            {renderMarkedText(seg.text, citations)}
          </p>
        ))
      ) : streaming ? (
        <p style={{ fontSize: 15.5, lineHeight: 1.55, color: T.text, margin: 0 }}>{liveTokens}</p>
      ) : (
        <p style={{ fontSize: 13, color: T.faint, fontStyle: "italic", margin: 0 }}>
          No grounded works retrieved for this turn.
        </p>
      )}

      {!streaming && mode === "john" && segments.length > 0 && (
        <span
          data-testid="mode-chip-oracle"
          style={{ ...MONO_LABEL, alignSelf: "flex-start", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 20, padding: "3px 9px" }}
        >
          the oracle
        </span>
      )}

      {ungrounded.map((u, i) => (
        <div key={i} style={{ borderTop: `1px solid ${T.hair}`, paddingTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={MONO_LABEL}>{u.kind === "web" ? "web · unverified" : "analogy · unproven"}</div>
          <div style={{ fontSize: 13, lineHeight: 1.5, color: "rgba(237,237,239,0.78)" }}>
            {stripMarkersUnconditional(u.text)}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Zone 4: bridge / bridge_note / Fix-A opt-in ────────────────────────────────────────────── */

function BridgeCard({
  bridge,
  citations,
  sources,
  surfacedIn,
  mode,
}: {
  bridge: Bridge;
  citations: Citation[];
  sources?: SourceCard[];
  surfacedIn: SurfacedIn;
  mode?: string;
}) {
  const [fb, setFb] = useState<{ surprising?: boolean; useful?: boolean }>({});
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fire = async (partial: Record<string, unknown>, revert: () => void) => {
    setError(null);
    try {
      await sendFeedback({ pair_hash: bridge.pair_hash, surfaced_in: surfacedIn, mode, ...partial });
    } catch (e) {
      console.error("AnswerCard: feedback tap failed", e);
      revert();
      setError("!");
    }
  };

  const toggle = (key: "surprising" | "useful") => {
    const prev = fb[key];
    const next = !prev;
    setFb((s) => ({ ...s, [key]: next }));
    void fire({ [key]: next }, () => setFb((s) => ({ ...s, [key]: prev })));
  };

  const dismiss = () => {
    setDismissed(true);
    void fire({ dismissed: true }, () => setDismissed(false));
  };

  if (dismissed) {
    return (
      <div data-testid="bridge-dismissed" style={{ fontSize: 12, color: T.faint, fontStyle: "italic" }}>
        dismissed{error ? ` ${error}` : ""}
      </div>
    );
  }

  return (
    <div
      data-testid="bridge-card"
      style={{
        background: BRIDGE_TINT.bg,
        border: `1px solid ${BRIDGE_TINT.border}`,
        borderRadius: 14,
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 9,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ ...MONO_LABEL, color: BRIDGE_TINT.text }}>analogy · unverified</span>
          <span
            data-testid="far-domain-chip"
            style={{ fontSize: 10.5, fontFamily: T.mono, color: domainColor(bridge.far_domain), border: "1px solid rgba(255,255,255,0.12)", borderRadius: 20, padding: "2px 8px" }}
          >
            {bridge.far_domain}
          </span>
        </div>
        <span
          data-testid="dismiss-btn"
          role="button"
          onClick={dismiss}
          style={{ cursor: "pointer", color: T.muted, fontSize: 13, padding: 2 }}
        >
          ✕
        </span>
      </div>

      <div data-testid="systematicity-meter" style={{ height: 4, borderRadius: 2, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.round(Math.max(0, Math.min(1, bridge.systematicity)) * 100)}%`, background: BRIDGE_TINT.text }} />
      </div>

      <p style={{ fontSize: 14, lineHeight: 1.5, color: T.text, margin: 0 }}>{stripMarkersUnconditional(bridge.claim)}</p>

      {bridge.endpoints && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {bridge.endpoints.map((wid) => (
            <span
              key={wid}
              data-testid="endpoint-chip"
              style={{ fontSize: 11.5, fontFamily: T.mono, color: T.grounded, border: "1px solid rgba(91,214,160,0.35)", borderRadius: 8, padding: "3px 8px" }}
            >
              {resolveTitle(wid, citations, sources)}
            </span>
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button
          data-testid="fb-surprising"
          aria-pressed={fb.surprising === true}
          onClick={() => toggle("surprising")}
          style={{
            fontSize: 12,
            padding: "5px 11px",
            borderRadius: 8,
            cursor: "pointer",
            border: `1px solid ${fb.surprising ? BRIDGE_TINT.text : "rgba(255,255,255,0.14)"}`,
            background: fb.surprising ? "rgba(201,166,255,0.18)" : "transparent",
            color: fb.surprising ? BRIDGE_TINT.text : T.muted,
          }}
        >
          Surprising?
        </button>
        <button
          data-testid="fb-useful"
          aria-pressed={fb.useful === true}
          onClick={() => toggle("useful")}
          style={{
            fontSize: 12,
            padding: "5px 11px",
            borderRadius: 8,
            cursor: "pointer",
            border: `1px solid ${fb.useful ? BRIDGE_TINT.text : "rgba(255,255,255,0.14)"}`,
            background: fb.useful ? "rgba(201,166,255,0.18)" : "transparent",
            color: fb.useful ? BRIDGE_TINT.text : T.muted,
          }}
        >
          Useful?
        </button>
        {error && (
          <span data-testid="fb-error" style={{ color: "#ef476f", fontSize: 12 }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

function BridgeZone({
  payload,
  sources,
  onOptInAnalogy,
}: {
  payload: Partial<TurnPayload>;
  sources?: SourceCard[];
  onOptInAnalogy: () => void;
}) {
  const lane = payload.lane;
  const bridge = payload.bridge ?? null;
  const bridgeNote = payload.bridge_note ?? null;
  const optIn = payload.analogy_opt_in ?? false;
  const surfacedIn: SurfacedIn = lane === "C" ? "laneC" : lane === "B" ? "laneB" : "laneA_optin";

  let content: ReactNode = null;
  if (bridge) {
    content = (
      <BridgeCard
        key={bridge.pair_hash}
        bridge={bridge}
        citations={payload.citations ?? []}
        sources={sources}
        surfacedIn={surfacedIn}
        mode={payload.mode}
      />
    );
  } else if (bridgeNote) {
    content = (
      <div data-testid="bridge-note" style={{ fontSize: 13, fontStyle: "italic", color: T.faint }}>
        {stripMarkersUnconditional(bridgeNote)}
      </div>
    );
  } else if (lane === "A" && optIn) {
    content = (
      <button
        data-testid="optin-btn"
        onClick={onOptInAnalogy}
        style={{
          alignSelf: "flex-start",
          fontSize: 12.5,
          fontWeight: 500,
          padding: "8px 14px",
          borderRadius: 20,
          border: "1px solid rgba(255,255,255,0.16)",
          background: "rgba(255,255,255,0.03)",
          color: T.text,
          cursor: "pointer",
        }}
      >
        view a cross-domain angle?
      </button>
    );
  }

  if (!content) return null;
  return (
    <div data-testid="az-bridge" style={{ display: "flex", flexDirection: "column" }}>
      {content}
    </div>
  );
}

/* ── Zone 5: mode termination ────────────────────────────────────────────────────────────────── */

function TerminationZone({
  payload,
  onSubmitQuery,
}: {
  payload: Partial<TurnPayload>;
  onSubmitQuery: (q: string) => void;
}) {
  if (payload.mode !== "joe" || !payload.trailing_question) return null;
  const accent = PERSONAS.joe.accent;
  const tq = payload.trailing_question;
  return (
    <div
      data-testid="az-termination"
      onClick={() => onSubmitQuery(tq)}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "12px 14px",
        borderRadius: 12,
        border: `1px solid ${PERSONAS.joe.accentSoft}`,
        background: "rgba(232,114,74,0.06)",
        cursor: "pointer",
      }}
    >
      <span data-testid="termination-tap" style={{ color: accent, flex: "none", paddingTop: 1, fontFamily: T.mono, fontSize: 13 }}>
        ↳
      </span>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ ...MONO_LABEL, color: accent }}>he hands you the leap</span>
        <span style={{ fontSize: 14.5, lineHeight: 1.5, color: T.text, fontWeight: 500 }}>{tq}</span>
      </div>
    </div>
  );
}

/* ── Zone 6: related follow-ups ──────────────────────────────────────────────────────────────── */

function FollowupsZone({
  payload,
  onSubmitQuery,
}: {
  payload: Partial<TurnPayload>;
  onSubmitQuery: (q: string) => void;
}) {
  const mode = payload.mode;
  const tq = payload.trailing_question ?? null;
  const related = payload.related_followups ?? [];
  const items: { text: string; primary: boolean }[] = [];
  if (mode === "joe" && tq) items.push({ text: tq, primary: true });
  for (const r of related) {
    if (items.length >= 3) break;
    if (r === tq) continue;
    items.push({ text: r, primary: false });
  }

  return (
    <div data-testid="az-followups" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {items.length === 0 && <span style={{ fontSize: 11.5, color: T.faint }}>no follow-ups suggested</span>}
      {items.map((it, i) => (
        <button
          key={i}
          data-testid={it.primary ? "followup-primary" : `followup-secondary-${i}`}
          onClick={() => onSubmitQuery(it.text)}
          style={
            it.primary
              ? {
                  fontSize: 13,
                  fontWeight: 600,
                  padding: "8px 14px",
                  borderRadius: 20,
                  border: `1px solid ${PERSONAS.joe.accent}`,
                  background: PERSONAS.joe.accentSoft,
                  color: T.text,
                  cursor: "pointer",
                }
              : {
                  fontSize: 12.5,
                  fontWeight: 500,
                  padding: "7px 13px",
                  borderRadius: 20,
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "transparent",
                  color: "rgba(237,237,239,0.7)",
                  cursor: "pointer",
                }
          }
        >
          {it.text}
        </button>
      ))}
    </div>
  );
}

/* ── Zone 7: footer ──────────────────────────────────────────────────────────────────────────── */

function FooterZone({
  payload,
  streaming,
  onRegenerate,
}: {
  payload: Partial<TurnPayload>;
  streaming: boolean;
  onRegenerate?: () => void;
}) {
  const mode = payload.mode as Mode | undefined;
  const otherMode: Mode | undefined = mode === "john" ? "joe" : mode === "joe" ? "john" : undefined;
  const otherName = otherMode ? PERSONAS[otherMode].name : "other mode";

  const copy = () => {
    const text = (payload.grounded ?? []).map((g) => stripMarkersUnconditional(g.text)).join("\n\n");
    const citeLines = (payload.citations ?? [])
      .map((c) => `[${c.n}] ${c.title}${c.doi ? ` (doi:${c.doi})` : ""}`)
      .join("\n");
    const full = citeLines ? `${text}\n\nSources:\n${citeLines}` : text;
    try {
      void navigator.clipboard?.writeText?.(full)?.catch(() => {});
    } catch {
      // clipboard unavailable (e.g. insecure context/test env) — non-fatal
    }
  };

  return (
    <div data-testid="az-footer" style={{ display: "flex", gap: 8, paddingTop: 4 }}>
      <button
        data-testid="copy-answer-btn"
        onClick={copy}
        style={{ fontSize: 12, padding: "6px 12px", borderRadius: 8, border: "1px solid rgba(255,255,255,0.12)", background: "transparent", color: T.muted, cursor: "pointer" }}
      >
        Copy answer
      </button>
      <button
        data-testid="regenerate-btn"
        disabled={streaming}
        onClick={() => onRegenerate?.()}
        style={{
          fontSize: 12,
          padding: "6px 12px",
          borderRadius: 8,
          border: "1px solid rgba(255,255,255,0.12)",
          background: "transparent",
          color: streaming ? T.faint : T.muted,
          cursor: streaming ? "not-allowed" : "pointer",
          opacity: streaming ? 0.5 : 1,
        }}
      >
        Regenerate as {otherName}
      </button>
    </div>
  );
}

/* ── Top level ───────────────────────────────────────────────────────────────────────────────── */

export default function AnswerCard({
  payload,
  sources,
  streaming,
  stageHistory,
  liveTokens,
  onSubmitQuery,
  onOptInAnalogy,
  onRegenerate,
}: AnswerCardProps) {
  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.09)", borderRadius: 16, background: T.cardBg, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
      <StageZone streaming={streaming} stageHistory={stageHistory} payload={payload} />
      <SourcesZone sources={sources} citations={payload.citations ?? []} />
      <GroundedZone payload={payload} streaming={streaming} liveTokens={liveTokens} />
      <BridgeZone payload={payload} sources={sources} onOptInAnalogy={onOptInAnalogy} />
      <TerminationZone payload={payload} onSubmitQuery={onSubmitQuery} />
      <FollowupsZone payload={payload} onSubmitQuery={onSubmitQuery} />
      <FooterZone payload={payload} streaming={streaming} onRegenerate={onRegenerate} />
    </div>
  );
}
