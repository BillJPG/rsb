import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import AnswerCard from "./AnswerCard";
import {
  getGraph,
  getProviders,
  getThread,
  getThreads,
  parseGroundedJson,
  streamChat,
  synthesizeThread,
  type Bridge,
  type Citation,
  type GNode,
  type GraphData,
  type ProviderInfo,
  type SourceCard,
  type ThreadRow,
  type TurnPayload,
} from "./api";
import GraphPanel from "./GraphPanel";
import Provenance, { type ProvenanceTarget } from "./Provenance";
import { PERSONAS, T, domainColor } from "./theme";

type Mode = "john" | "joe";
// Every assistant turn — live-streamed OR reloaded from `/threads/{tid}` — is this ONE shape: the
// seven-zone AnswerCard. Reload (Task 5) builds it via `parseGroundedJson`, the SAME parser a live
// turn's `grounded` SSE event implicitly matches, so a reloaded row and a freshly-streamed row are
// indistinguishable to AnswerCard — there is no separate "legacy" render path to keep in sync.
type Turn =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      kind: "v2";
      /** the query that produced this turn — needed to resubmit with opt_in_analogy on Fix-A tap */
      query: string;
      payload: Partial<TurnPayload>;
      streaming: boolean;
      stageHistory: { stage: string; label: string }[];
      liveTokens: string;
      sources: SourceCard[];
    };
type V2Turn = Extract<Turn, { role: "assistant"; kind: "v2" }>;

/** Tolerant JSON.parse for the OTHER message-row JSON columns (bridge_json/ungrounded_json/
 *  followups_json) — same never-throw contract as `parseGroundedJson`, just without a shape to
 *  reconcile (these columns only ever had one shape). A garbled row degrades to `fallback` instead
 *  of crashing thread reload. */
function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    console.warn("safeParseJson: invalid JSON, using fallback", raw);
    return fallback;
  }
}

const Svg = ({
  size = 16,
  sw = 2,
  fill = "none",
  children,
}: {
  size?: number;
  sw?: number;
  fill?: string;
  children: ReactNode;
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={fill}
    stroke="currentColor"
    strokeWidth={sw}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

const personaGlyph = (mode: Mode, size = 16) =>
  mode === "john" ? (
    <Svg size={size} sw={1.8}>
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.6" />
    </Svg>
  ) : (
    <Svg size={size} sw={1.8}>
      <path d="M4 4l8.5 8.5M20 4l-8.5 8.5" />
      <path d="M13.5 13.5L18 18M10.5 13.5L6 18" />
    </Svg>
  );

const MONO_LABEL: CSSProperties = {
  fontFamily: T.mono,
  fontSize: 10,
  letterSpacing: "0.09em",
  color: T.faint,
  textTransform: "uppercase",
};

export default function App() {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("rsb_mode") as Mode) || "joe");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [threadId, setThreadId] = useState<string | undefined>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [graph, setGraph] = useState<GraphData>({ nodes: [], edges: [] });
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightTab, setRightTab] = useState<"graph" | "sources">("graph");
  const [openMenu, setOpenMenu] = useState<"" | "mode" | "provider" | "model">("");
  const [selNode, setSelNode] = useState<GNode | null>(null);
  const [search, setSearch] = useState("");
  // F3 provenance panel: which work_id's provenance is currently open (right panel, "sources" tab
  // — also reachable by clicking a work node on the "graph" tab, see GraphPanel's onSelect below).
  const [provTarget, setProvTarget] = useState<ProvenanceTarget | null>(null);

  useEffect(() => {
    getProviders()
      .then((p) => {
        setProviders(p.providers);
        setProvider(p.default.provider);
        setModel(p.default.model);
      })
      .catch(() => {});
    getThreads().then((r) => setThreads(r.threads)).catch(() => {});
  }, []);

  useEffect(() => localStorage.setItem("rsb_mode", mode), [mode]);

  // Keep the newest message in view — the last AI answer should never be stranded off-screen.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  const persona = PERSONAS[mode];
  const curProvider = providers.find((p) => p.id === provider);
  // Task 10: gate the "Synthesize thread" button on there being at least 2 assistant turns to
  // combine — a single turn has nothing to synthesize across.
  const assistantCount = turns.filter((t) => t.role === "assistant").length;

  // Applies a mutation to the LAST turn only if it is still the in-flight v2 assistant turn — a
  // no-op once `done`/`error` has landed or if a newer turn has since been appended.
  const updateLastAssistant = (mutator: (t: V2Turn) => V2Turn) => {
    setTurns((ts) => {
      const last = ts[ts.length - 1];
      if (!last || last.role !== "assistant" || last.kind !== "v2") return ts;
      return [...ts.slice(0, -1), mutator(last)];
    });
  };

  const send = async (
    overrideQuery?: string,
    opts?: { optInAnalogy?: boolean; operator?: string; goal?: string },
  ) => {
    const q = (overrideQuery ?? input).trim();
    if (!q || sending) return;
    setInput("");
    setErr(null);
    setSending(true);
    setTurns((t) => [
      ...t,
      { role: "user", text: q },
      {
        role: "assistant",
        kind: "v2",
        query: q,
        payload: { mode },
        streaming: true,
        stageHistory: [],
        liveTokens: "",
        sources: [],
      },
    ]);
    try {
      await streamChat(
        {
          query: q,
          mode,
          provider,
          model,
          thread_id: threadId,
          opt_in_analogy: opts?.optInAnalogy,
          operator: opts?.operator,
          goal: opts?.goal,
        },
        (ev) => {
          if (ev.event === "stage") {
            updateLastAssistant((t) => ({
              ...t,
              stageHistory: [...t.stageHistory, { stage: ev.stage, label: ev.label }],
              payload: { ...t.payload, lane: ev.lane ?? t.payload.lane, operator: ev.operator ?? t.payload.operator },
            }));
          } else if (ev.event === "sources") {
            updateLastAssistant((t) => ({ ...t, sources: ev.sources }));
          } else if (ev.event === "token") {
            updateLastAssistant((t) => ({ ...t, liveTokens: t.liveTokens + ev.text }));
          } else if (ev.event === "grounded") {
            updateLastAssistant((t) => ({ ...t, payload: { ...t.payload, grounded: ev.segments, citations: ev.citations } }));
          } else if (ev.event === "bridge") {
            updateLastAssistant((t) => ({ ...t, payload: { ...t.payload, bridge: ev.bridge } }));
          } else if (ev.event === "bridge_note") {
            updateLastAssistant((t) => ({ ...t, payload: { ...t.payload, bridge_note: ev.bridge_note } }));
          } else if (ev.event === "termination") {
            updateLastAssistant((t) => ({ ...t, payload: { ...t.payload, mode: ev.mode, trailing_question: ev.trailing_question } }));
          } else if (ev.event === "followups") {
            updateLastAssistant((t) => ({ ...t, payload: { ...t.payload, related_followups: ev.related_followups } }));
          } else if (ev.event === "error") {
            setErr(ev.message);
            updateLastAssistant((t) => ({ ...t, streaming: false }));
          } else if (ev.event === "done") {
            const d = ev.payload;
            setThreadId(d.thread_id);
            updateLastAssistant((t) => ({ ...t, streaming: false, payload: d }));
            setGraph(d.graph as GraphData);
            getThreads().then((r) => setThreads(r.threads)).catch(() => {});
          }
        },
      );
    } catch (e) {
      setErr(String(e));
      updateLastAssistant((t) => ({ ...t, streaming: false }));
    } finally {
      setSending(false);
    }
  };

  // Regenerate-in-other-mode succeeded (AnswerCard called api.regenerate directly and is handing
  // us the resulting TurnPayload) — APPEND a new v2 turn, never overwrite the one that triggered
  // it. `query` carries the originating turn's query forward so a later opt-in/clarify tap on the
  // new card can still resubmit the same underlying question.
  const appendRegenerated = (query: string, payload: TurnPayload) => {
    setTurns((t) => [
      ...t,
      {
        role: "assistant",
        kind: "v2",
        query,
        payload,
        streaming: false,
        stageHistory: [],
        liveTokens: "",
        sources: [],
      },
    ]);
    setThreadId(payload.thread_id);
    setGraph(payload.graph as GraphData);
    getThreads().then((r) => setThreads(r.threads)).catch(() => {});
  };

  // Task 10: "Synthesize thread" — combine the thread's grounded answers into one new card via
  // POST /threads/{tid}/synthesize (Task 9's synthesizeThread), then APPEND it as a v2 turn — same
  // append-never-overwrite pattern as appendRegenerated above. `kind: "synthesis"` is forced onto
  // the payload so Task 11's zone gating can key off it even if the backend ever omits it.
  const doSynthesize = async () => {
    if (!threadId || synthesizing) return;
    setSynthesizing(true);
    try {
      const payload = await synthesizeThread(threadId, { provider, model, mode });
      setTurns((t) => [
        ...t,
        { role: "assistant", kind: "v2", query: "", payload: { ...payload, kind: "synthesis" },
          streaming: false, stageHistory: [], liveTokens: "", sources: [] },
      ]);
    } catch (e) {
      setErr(String(e));
    } finally {
      setSynthesizing(false);
    }
  };

  const newChat = () => {
    setTurns([]);
    setThreadId(undefined);
    setGraph({ nodes: [], edges: [] });
    setSelNode(null);
  };

  // Reload builds the SAME v2 shape a live turn builds, via `parseGroundedJson` — the one parser
  // that already tolerates the old flat-array grounded_json shape (Task 2) as well as the current
  // {segments,citations} shape. `query` on each assistant turn is paired from the immediately
  // preceding user message (message rows come back in insertion order: user, assistant, user,
  // assistant, ... — the same order `send()` appends them in), so a reloaded card's Fix-A opt-in /
  // clarify taps can still resubmit the right question. `message_id`/`trace_id` now come straight
  // off the row (Task 6: /threads/{tid} SELECT added `id,trace_id`) so the regenerate button is
  // LIVE on a reloaded card too — older rows from before this passthrough existed simply have no
  // `id`, so `message_id` stays undefined there and the button degrades to disabled (safe, honest,
  // never a fabricated id). `confidence`, `clarify`, `extraction` are still never persisted, so
  // those stay undefined/null.
  const loadThread = async (id: string) => {
    const t = await getThread(id);
    let lastQuery = "";
    const nextTurns: Turn[] = t.messages.map((m): Turn => {
      if (m.role === "user") {
        lastQuery = m.content || "";
        return { role: "user", text: lastQuery };
      }
      const { segments, citations } = parseGroundedJson(m.grounded_json);
      const payload: Partial<TurnPayload> = {
        thread_id: id,
        message_id: m.id,
        trace_id: m.trace_id ?? undefined,
        mode: (m.mode as Mode) || "joe",
        lane: m.lane,
        operator: m.operator,
        grounded: segments,
        citations,
        ungrounded: safeParseJson<{ text: string; kind: string }[]>(m.ungrounded_json, []),
        bridge: safeParseJson<Bridge | null>(m.bridge_json, null),
        bridge_note: m.bridge_note ?? null,
        trailing_question: m.trailing_question ?? null,
        related_followups: safeParseJson<string[]>(m.followups_json, []),
        clarify: null,
        analogy_opt_in: false,
        extraction: null,
      };
      return {
        role: "assistant",
        kind: "v2",
        query: lastQuery,
        payload,
        streaming: false,
        stageHistory: [],
        liveTokens: "",
        sources: [],
      };
    });
    setTurns(nextTurns);
    setThreadId(id);
    setSelNode(null);
    setProvTarget(null);
    getGraph(id).then(setGraph).catch(() => {});
  };

  // Deep link: /?t=<thread_id> opens that session on load (shareable/reloadable).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("t");
    if (t) void loadThread(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickProvider = (id: string) => {
    setProvider(id);
    const p = providers.find((x) => x.id === id);
    setModel(p?.models[0] || "");
    setOpenMenu("");
  };

  const sources = useMemo(
    () => graph.nodes.filter((n) => n.kind === "work"),
    [graph],
  );
  // F5: legend derived from the domains ACTUALLY present in this thread's graph, never a hardcoded
  // finance/ecology pair — a thread whose works land in, say, "public health" and "materials
  // science" must show exactly those two, not the two domains this demo happened to be built on.
  const legendDomains = useMemo(() => {
    const set = new Set<string>();
    for (const n of graph.nodes) if (n.domain) set.add(n.domain);
    return Array.from(set).sort();
  }, [graph]);
  const filteredThreads = threads.filter((t) =>
    (t.title || "").toLowerCase().includes(search.toLowerCase()),
  );

  // F3 provenance: work_id -> grounded-segment texts that cite it, across every turn in the thread.
  // Citation numbers are scoped to the turn that assigned them (synth.number_candidates restarts
  // at 1 per turn), so this resolves `n -> work_id` PER TURN before matching — a global n->work_id
  // table would silently cross-wire two different turns' citation #1.
  const citedByWork = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const t of turns) {
      if (t.role !== "assistant") continue;
      const citations = t.payload.citations ?? [];
      for (const seg of t.payload.grounded ?? []) {
        for (const n of seg.citations) {
          const c = citations.find((cc) => cc.n === n);
          if (!c?.work_id) continue;
          const arr = map.get(c.work_id) ?? [];
          arr.push(seg.text);
          map.set(c.work_id, arr);
        }
      }
    }
    return map;
  }, [turns]);

  // Resolves a work_id into a provenance target from whatever's actually in app state — a matching
  // Citation (title/doi) from any turn, a matching live `sources` card (year), a matching graph
  // node (label/url as last-resort fallback). No dead chips (F3 AC): missing metadata degrades to
  // a title-only panel (Provenance.tsx renders every field as optional) rather than failing to open.
  const openProvenance = (workId: string, fallback: { title?: string | null; url?: string | null }) => {
    let title = fallback.title || workId;
    let doi: string | null = null;
    let year: number | null = null;
    let url: string | null = fallback.url ?? null;
    for (const t of turns) {
      if (t.role !== "assistant") continue;
      const c: Citation | undefined = (t.payload.citations ?? []).find((cc) => cc.work_id === workId);
      if (c) {
        title = c.title || title;
        doi = c.doi ?? doi;
      }
      const s = (t.sources ?? []).find((ss) => ss.work_id === workId);
      if (s) {
        title = s.title || title;
        year = s.year ?? year;
        url = s.url ?? url;
      }
    }
    setProvTarget({ workId, title, doi, year, url });
  };

  const showInGraph = (workId: string) => {
    setRightTab("graph");
    setSelNode(graph.nodes.find((n) => n.work_id === workId) ?? null);
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: T.appBg,
        display: "flex",
        justifyContent: "center",
        padding: 20,
        fontFamily: T.sans,
        color: T.text,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 1360,
          height: "calc(100vh - 40px)",
          background: T.winBg,
          border: `1px solid ${T.border}`,
          borderRadius: 22,
          boxShadow: "0 40px 130px rgba(0,0,0,0.65)",
          backdropFilter: "blur(14px)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* header */}
        <div
          style={{
            height: 64,
            flex: "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 20px",
            borderBottom: `1px solid ${T.hair}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
            <div
              style={{
                width: 11,
                height: 11,
                borderRadius: "50%",
                background: T.grounded,
                boxShadow: "0 0 10px rgba(91,214,160,0.7)",
              }}
            />
            <div style={{ fontWeight: 700, fontSize: 17, letterSpacing: "0.04em" }}>RSB</div>
            <div style={{ ...MONO_LABEL, paddingTop: 2 }}>research&nbsp;sandbox</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontFamily: T.mono, fontSize: 10.5, color: T.faint }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: persona.accent }} />
            {curProvider?.name || provider} · {model}
          </div>
        </div>

        <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
          {/* sidebar */}
          {sidebarOpen ? (
            <div style={{ width: 264, flex: "none", borderRight: `1px solid ${T.hair}`, display: "flex", flexDirection: "column", background: T.sideBg }}>
              <div style={{ padding: "14px 14px 10px", display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={MONO_LABEL}>chats</div>
                  <div onClick={() => setSidebarOpen(false)} title="Collapse" style={{ cursor: "pointer", color: T.muted, display: "flex", padding: 4 }}>
                    <Svg size={16}>
                      <path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" />
                    </Svg>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, border: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.02)", borderRadius: 10, padding: "8px 11px" }}>
                  <span style={{ color: T.faint, display: "flex" }}>
                    <Svg size={14}>
                      <circle cx="11" cy="11" r="7" />
                      <path d="M21 21l-4.3-4.3" />
                    </Svg>
                  </span>
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search chats" style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: T.text, fontSize: 12.5 }} />
                </div>
                <div onClick={newChat} style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 12px", borderRadius: 10, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.02)", cursor: "pointer", fontSize: 13, fontWeight: 500 }}>
                  <Svg size={15}>
                    <path d="M12 5v14M5 12h14" />
                  </Svg>
                  New chat
                </div>
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "2px 8px 12px" }}>
                {filteredThreads.length === 0 && (
                  <div style={{ padding: "10px", fontSize: 12, color: T.faint }}>No chats yet.</div>
                )}
                {filteredThreads.map((t) => {
                  const on = t.id === threadId;
                  return (
                    <div key={t.id} onClick={() => loadThread(t.id)} style={{ display: "flex", flexDirection: "column", gap: 2, padding: "9px 10px", borderRadius: 9, cursor: "pointer", background: on ? "rgba(255,255,255,0.06)" : "transparent" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ width: 6, height: 6, borderRadius: "50%", flex: "none", background: on ? PERSONAS[(t.mode as Mode) || "joe"].accent : "rgba(255,255,255,0.22)" }} />
                        <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title || "Untitled"}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ width: 56, flex: "none", borderRight: `1px solid ${T.hair}`, display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "14px 0", background: T.sideBg }}>
              <div onClick={() => setSidebarOpen(true)} title="Expand chats" style={{ cursor: "pointer", color: T.muted, display: "flex", padding: 6 }}>
                <Svg size={17}>
                  <path d="M13 17l5-5-5-5M6 17l5-5-5-5" />
                </Svg>
              </div>
              <div onClick={newChat} title="New chat" style={{ cursor: "pointer", color: "rgba(237,237,239,0.7)", display: "flex", width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 9, border: "1px solid rgba(255,255,255,0.12)" }}>
                <Svg size={15}>
                  <path d="M12 5v14M5 12h14" />
                </Svg>
              </div>
            </div>
          )}

          {/* center */}
          <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "34px 40px 16px", display: "flex", flexDirection: "column", gap: 22 }}>
              {turns.length === 0 && <EmptyState onPick={(t) => setInput(t)} />}
              {turns.map((turn, i) =>
                turn.role === "user" ? (
                  <div key={i} style={{ display: "flex", justifyContent: "flex-end" }}>
                    <div style={{ maxWidth: "66%", background: "rgba(70,108,180,0.26)", border: "1px solid rgba(110,150,220,0.3)", color: "#dfe8fb", padding: "11px 15px", borderRadius: "16px 16px 4px 16px", fontSize: 15, lineHeight: 1.45 }}>{turn.text}</div>
                  </div>
                ) : (
                  <AnswerCard
                    key={i}
                    payload={turn.payload}
                    sources={turn.sources}
                    streaming={turn.streaming}
                    stageHistory={turn.stageHistory}
                    liveTokens={turn.liveTokens}
                    onSubmitQuery={(q) => send(q)}
                    onOptInAnalogy={() => send(turn.query, { optInAnalogy: true })}
                    onClarify={(operator, goal) => send(turn.query, { operator, goal })}
                    onRegenerated={(payload) => appendRegenerated(turn.query, payload)}
                    // F3 ruling (Task 6): a second tap on an already-selected `[n]` marker opens
                    // this THIS turn's citation in the provenance panel — resolve n -> work_id
                    // scoped to this turn's own citations (same per-turn scoping as citedByWork
                    // above; citation numbers restart at 1 per turn) and switch to the sources tab
                    // so the panel that just opened is actually visible.
                    onOpenProvenance={(n) => {
                      const c = (turn.payload.citations ?? []).find((cc) => cc.n === n);
                      if (!c?.work_id) return;
                      setRightTab("sources");
                      openProvenance(c.work_id, { title: c.title, url: c.doi ? `https://doi.org/${c.doi}` : null });
                    }}
                  />
                ),
              )}
              {err && (
                <div style={{ fontSize: 12, color: "#ef476f", fontFamily: T.mono }}>error: {err} — is the backend running?</div>
              )}
              <div ref={endRef} />
            </div>

            {assistantCount >= 2 && (
              <div style={{ flex: "none", padding: "0 30px 4px" }}>
                <button
                  data-testid="synthesize-thread-btn"
                  onClick={() => void doSynthesize()}
                  disabled={synthesizing}
                  style={{ fontSize: 12.5, fontWeight: 600, padding: "8px 14px", borderRadius: 20,
                           border: `1px solid ${persona.accent}`, background: persona.accentSoft,
                           color: T.text, cursor: synthesizing ? "not-allowed" : "pointer",
                           opacity: synthesizing ? 0.6 : 1 }}
                >
                  {synthesizing ? "Synthesizing…" : "Synthesize thread"}
                </button>
              </div>
            )}

            {/* composer */}
            <div style={{ flex: "none", padding: "14px 30px 20px" }}>
              <div style={{ border: "1px solid rgba(255,255,255,0.12)", background: "#131316", borderRadius: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 8px 8px 16px" }}>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && send()}
                    placeholder="Ask more — or switch mode to change how it thinks…"
                    style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: T.text, fontSize: 14, padding: "8px 0" }}
                  />
                  <div onClick={() => send()} style={{ width: 38, height: 38, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flex: "none", background: persona.accent, opacity: sending ? 0.5 : 1 }}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#0d0d10" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderTop: `1px solid ${T.hair}`, position: "relative" }}>
                  {/* mode */}
                  <Picker
                    label="mode"
                    value={persona.name}
                    glyph={personaGlyph(mode, 14)}
                    accent={persona.accent}
                    accentSoft={persona.accentSoft}
                    open={openMenu === "mode"}
                    onToggle={() => setOpenMenu(openMenu === "mode" ? "" : "mode")}
                  >
                    {(["john", "joe"] as Mode[]).map((id) => {
                      const p = PERSONAS[id];
                      return (
                        <div key={id} onClick={() => { setMode(id); setOpenMenu(""); }} style={{ display: "flex", gap: 11, padding: "11px 10px", borderRadius: 11, cursor: "pointer", background: mode === id ? "rgba(255,255,255,0.05)" : "transparent" }}>
                          <div style={{ width: 34, height: 34, borderRadius: 10, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: p.accentSoft, color: p.accent }}>{personaGlyph(id, 17)}</div>
                          <div style={{ flex: 1 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{p.name}</div>
                              {mode === id && <span style={{ color: p.accent }}><Svg size={15} sw={2.4}><path d="M20 6L9 17l-5-5" /></Svg></span>}
                            </div>
                            <div style={{ fontSize: 10.5, fontFamily: T.mono, color: p.accent }}>{p.role}</div>
                            <div style={{ fontSize: 12, lineHeight: 1.45, color: "rgba(237,237,239,0.6)" }}>{p.desc}</div>
                          </div>
                        </div>
                      );
                    })}
                  </Picker>

                  <div style={{ width: 1, height: 26, background: "rgba(255,255,255,0.08)" }} />

                  {/* provider */}
                  <Picker
                    label="provider"
                    value={curProvider?.name || provider}
                    open={openMenu === "provider"}
                    onToggle={() => setOpenMenu(openMenu === "provider" ? "" : "provider")}
                  >
                    {providers.map((p) => (
                      <div key={p.id} onClick={() => pickProvider(p.id)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 10px", borderRadius: 9, cursor: "pointer", background: p.id === provider ? "rgba(255,255,255,0.05)" : "transparent", opacity: p.has_key ? 1 : 0.5 }}>
                        <div style={{ fontSize: 13, fontWeight: 500 }}>{p.name}{!p.has_key && " ·no key"}</div>
                        {p.id === provider && <span style={{ color: persona.accent }}><Svg size={14} sw={2.4}><path d="M20 6L9 17l-5-5" /></Svg></span>}
                      </div>
                    ))}
                  </Picker>

                  {/* model */}
                  <Picker
                    label="model"
                    value={model}
                    open={openMenu === "model"}
                    onToggle={() => setOpenMenu(openMenu === "model" ? "" : "model")}
                  >
                    {(curProvider?.models || []).map((m) => (
                      <div key={m} onClick={() => { setModel(m); setOpenMenu(""); }} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 10px", borderRadius: 9, cursor: "pointer", background: m === model ? "rgba(255,255,255,0.05)" : "transparent" }}>
                        <div style={{ fontSize: 12.5, fontWeight: 500 }}>{m}</div>
                        {m === model && <span style={{ color: persona.accent }}><Svg size={14} sw={2.4}><path d="M20 6L9 17l-5-5" /></Svg></span>}
                      </div>
                    ))}
                  </Picker>

                  <div style={{ flex: 1 }} />
                  {openMenu && <div onClick={() => setOpenMenu("")} style={{ position: "fixed", inset: 0, zIndex: 20 }} />}
                </div>
              </div>
            </div>
          </div>

          {/* right panel */}
          <div style={{ width: 366, flex: "none", borderLeft: `1px solid ${T.hair}`, display: "flex", flexDirection: "column", background: T.sideBg }}>
            <div style={{ padding: "16px 18px 12px", display: "flex", flexDirection: "column", gap: 13 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600 }}>Project</div>
                  <div style={{ fontFamily: T.mono, fontSize: 10.5, color: T.faint }}>{threadId ? threadId.slice(0, 8) : "new session"}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: T.grounded, fontFamily: T.mono }}>
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: T.grounded, animation: "rsbpulse 2s ease-in-out infinite" }} />live
                </div>
              </div>
              <div style={{ display: "flex", gap: 4, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 11, padding: 3 }}>
                {(["graph", "sources"] as const).map((tab) => (
                  <div key={tab} onClick={() => setRightTab(tab)} style={{ flex: 1, textAlign: "center", padding: "7px 0", borderRadius: 8, fontSize: 12.5, fontWeight: 600, cursor: "pointer", textTransform: "capitalize", background: rightTab === tab ? "rgba(255,255,255,0.09)" : "transparent", color: rightTab === tab ? T.text : "rgba(237,237,239,0.45)" }}>{tab}</div>
                ))}
              </div>
            </div>

            {rightTab === "graph" ? (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "8px 14px 16px", minHeight: 0 }}>
                <div style={{ ...MONO_LABEL, padding: "6px 4px 8px" }}>knowledge graph</div>
                <GraphPanel
                  graph={graph}
                  onSelect={(n) => {
                    setSelNode(n);
                    // F5 AC: node click -> provenance panel for WORK nodes specifically (a topic
                    // node has no scholarly metadata to show — it keeps the plain info box below).
                    if (n && n.kind === "work" && n.work_id) {
                      openProvenance(n.work_id, { title: n.label, url: n.url });
                    } else {
                      setProvTarget(null);
                    }
                  }}
                />
                {selNode && selNode.kind === "work" && provTarget ? (
                  <div style={{ marginTop: 8 }}>
                    <Provenance target={provTarget} citedBy={citedByWork.get(provTarget.workId ?? "") ?? []} onShowInGraph={showInGraph} />
                  </div>
                ) : (
                  selNode && (
                    <div style={{ border: "1px solid rgba(255,255,255,0.14)", borderRadius: 9, padding: "8px 11px", fontSize: 11, lineHeight: 1.5, background: "rgba(21,21,24,0.95)", marginTop: 8 }}>
                      <div style={{ fontWeight: 600 }}>{selNode.label}</div>
                      <div style={{ color: T.faint, fontFamily: T.mono, fontSize: 9.5 }}>
                        {selNode.kind} · {selNode.domain || "—"}
                      </div>
                      {selNode.url && (
                        <a href={selNode.url} target="_blank" rel="noopener noreferrer" style={{ color: "#8fbce6", fontSize: 11 }}>open source →</a>
                      )}
                    </div>
                  )
                )}
                <div data-testid="graph-legend" style={{ display: "flex", gap: 14, padding: "12px 4px 0", fontSize: 11, color: "rgba(237,237,239,0.6)", flexWrap: "wrap" }}>
                  {legendDomains.length === 0 ? (
                    <span style={{ color: T.faint }}>no domains yet</span>
                  ) : (
                    legendDomains.map((d) => <Legend key={d} color={domainColor(d)} label={d} />)
                  )}
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <span style={{ width: 16, borderTop: "1.6px solid #6ea0ff" }} />trace
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <span style={{ width: 16, borderTop: "1.6px dashed #e8724a" }} />bridge
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ flex: 1, overflow: "auto", padding: "8px 14px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
                {provTarget ? (
                  <>
                    <div
                      data-testid="prov-back"
                      role="button"
                      onClick={() => setProvTarget(null)}
                      style={{ ...MONO_LABEL, cursor: "pointer", padding: "6px 4px" }}
                    >
                      ← all sources
                    </div>
                    <Provenance
                      target={provTarget}
                      citedBy={citedByWork.get(provTarget.workId ?? "") ?? []}
                      onShowInGraph={showInGraph}
                      onClose={() => setProvTarget(null)}
                    />
                  </>
                ) : (
                  <>
                    <div style={{ ...MONO_LABEL, padding: "6px 4px 4px" }}>project sources</div>
                    {sources.length === 0 && <div style={{ fontSize: 12, color: T.faint, padding: 6 }}>Grounded works will appear here as you ask.</div>}
                    {sources.map((f) => (
                      <div
                        key={f.id}
                        role="button"
                        data-testid={`right-source-${f.work_id || f.id}`}
                        onClick={() => f.work_id && openProvenance(f.work_id, { title: f.label, url: f.url })}
                        style={{ cursor: "pointer", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: "11px 12px", background: "rgba(255,255,255,0.02)", display: "flex", gap: 11 }}
                      >
                        <div style={{ width: 32, height: 32, flex: "none", borderRadius: 9, background: "rgba(91,155,213,0.14)", color: "#8fbce6", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <Svg size={15} sw={1.8}>
                            <path d="M14 3v5h5" />
                            <path d="M6 3h8l5 5v11a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1z" />
                          </Svg>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{f.label}</div>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 4 }}>
                            <span style={{ fontFamily: T.mono, fontSize: 9.5, color: "rgba(237,237,239,0.55)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: 5, padding: "2px 6px" }}>OpenAlex</span>
                            <span style={{ fontSize: 10.5, color: domainColor(f.domain), fontFamily: T.mono }}>{f.domain}</span>
                            {f.url && (
                              <a
                                href={f.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                style={{ fontSize: 10.5, color: "#8fbce6" }}
                              >
                                open ↗
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── subcomponents ──────────────────────────────────────────────────────── */

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
      <span style={{ width: 9, height: 9, borderRadius: "50%", background: color }} />
      {label}
    </span>
  );
}

function EmptyState({ onPick }: { onPick: (t: string) => void }) {
  const chips = ["Big picture", "Actually do it", "Budget ~$5k"];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9, marginTop: 40 }}>
      <div style={{ fontSize: 12.5, color: T.muted }}>Sharpen first — pick an angle</div>
      <div style={{ display: "flex", gap: 9, flexWrap: "wrap" }}>
        {chips.map((c) => (
          <div key={c} onClick={() => onPick(c)} style={{ padding: "7px 14px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.14)", color: "rgba(237,237,239,0.65)", fontSize: 12.5, fontWeight: 500, cursor: "pointer" }}>{c}</div>
        ))}
      </div>
      <div style={{ fontSize: 13, color: T.faint, marginTop: 6, lineHeight: 1.6 }}>
        Ask a research question. You get grounded facts (with sources) held apart from unproven
        cross-domain analogies — and the graph on the right grows as you go.
      </div>
    </div>
  );
}

function Picker({
  label,
  value,
  glyph,
  accent,
  accentSoft,
  open,
  onToggle,
  children,
}: {
  label: string;
  value: string;
  glyph?: ReactNode;
  accent?: string;
  accentSoft?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div style={{ position: "relative" }}>
      <div onClick={onToggle} style={{ display: "flex", alignItems: "center", gap: 7, padding: "6px 10px 6px 6px", borderRadius: 11, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.035)", cursor: "pointer" }}>
        {glyph && (
          <div style={{ width: 24, height: 24, borderRadius: 7, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: accentSoft, color: accent }}>{glyph}</div>
        )}
        <div style={{ lineHeight: 1.1 }}>
          <div style={{ ...MONO_LABEL, fontSize: 9 }}>{label}</div>
          <div style={{ fontSize: 12.5, fontWeight: 600 }}>{value}</div>
        </div>
        <span style={{ color: T.muted }}>
          <Svg size={12}>
            <path d="M18 15l-6-6-6 6" />
          </Svg>
        </span>
      </div>
      {open && (
        <div style={{ position: "absolute", bottom: "calc(100% + 9px)", left: 0, minWidth: 210, background: "#151518", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 13, boxShadow: "0 -20px 64px rgba(0,0,0,0.6)", padding: 6, zIndex: 40 }}>
          {children}
        </div>
      )}
    </div>
  );
}

