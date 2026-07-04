import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import AnswerCard from "./AnswerCard";
import {
  getGraph,
  getProviders,
  getThread,
  getThreads,
  streamChat,
  type GNode,
  type GraphData,
  type Grounded,
  type ProviderInfo,
  type SourceCard,
  type ThreadRow,
  type TurnPayload,
  type Ungrounded,
} from "./api";
import GraphPanel from "./GraphPanel";
import { PERSONAS, T, domainColor } from "./theme";

type Mode = "john" | "joe";
// Two assistant shapes coexist during Phase 4: `legacy` is the pre-v2 flat render (still used by
// thread RELOAD until Task 5 rewires it — must not break); `v2` is the new seven-zone AnswerCard
// shape, fed progressively from SSE events as a turn streams in.
type Turn =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      kind: "legacy";
      mode: Mode;
      lane?: string;
      grounded: Grounded[];
      ungrounded: Ungrounded[];
      tq?: string | null;
    }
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
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [rightTab, setRightTab] = useState<"graph" | "sources">("graph");
  const [openMenu, setOpenMenu] = useState<"" | "mode" | "provider" | "model">("");
  const [selNode, setSelNode] = useState<GNode | null>(null);
  const [search, setSearch] = useState("");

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

  const newChat = () => {
    setTurns([]);
    setThreadId(undefined);
    setGraph({ nodes: [], edges: [] });
    setSelNode(null);
  };

  const loadThread = async (id: string) => {
    const t = await getThread(id);
    setTurns(
      t.messages.map((m): Turn =>
        m.role === "user"
          ? { role: "user", text: m.content || "" }
          : {
              role: "assistant",
              kind: "legacy",
              mode: (m.mode as Mode) || "joe",
              lane: m.lane,
              grounded: JSON.parse(m.grounded_json || "[]"),
              ungrounded: JSON.parse(m.ungrounded_json || "[]"),
              tq: m.trailing_question,
            },
      ),
    );
    setThreadId(id);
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
  const filteredThreads = threads.filter((t) =>
    (t.title || "").toLowerCase().includes(search.toLowerCase()),
  );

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
                ) : turn.kind === "legacy" ? (
                  <PersonaCard key={i} turn={turn} />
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
                  />
                ),
              )}
              {err && (
                <div style={{ fontSize: 12, color: "#ef476f", fontFamily: T.mono }}>error: {err} — is the backend running?</div>
              )}
              <div ref={endRef} />
            </div>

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
                <GraphPanel graph={graph} onSelect={setSelNode} />
                {selNode && (
                  <div style={{ border: "1px solid rgba(255,255,255,0.14)", borderRadius: 9, padding: "8px 11px", fontSize: 11, lineHeight: 1.5, background: "rgba(21,21,24,0.95)", marginTop: 8 }}>
                    <div style={{ fontWeight: 600 }}>{selNode.label}</div>
                    <div style={{ color: T.faint, fontFamily: T.mono, fontSize: 9.5 }}>
                      {selNode.kind} · {selNode.domain || "—"}
                    </div>
                    {selNode.url && (
                      <a href={selNode.url} target="_blank" rel="noopener noreferrer" style={{ color: "#8fbce6", fontSize: 11 }}>open source →</a>
                    )}
                  </div>
                )}
                <div style={{ display: "flex", gap: 14, padding: "12px 4px 0", fontSize: 11, color: "rgba(237,237,239,0.6)", flexWrap: "wrap" }}>
                  <Legend color={domainColor("finance")} label="finance" />
                  <Legend color={domainColor("ecology")} label="ecology" />
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <span style={{ width: 16, borderTop: "1.6px dashed #e8724a" }} />bridge
                  </span>
                </div>
              </div>
            ) : (
              <div style={{ flex: 1, overflow: "auto", padding: "8px 14px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ ...MONO_LABEL, padding: "6px 4px 4px" }}>project sources</div>
                {sources.length === 0 && <div style={{ fontSize: 12, color: T.faint, padding: 6 }}>Grounded works will appear here as you ask.</div>}
                {sources.map((f) => (
                  <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 12, padding: "11px 12px", background: "rgba(255,255,255,0.02)", display: "flex", gap: 11 }}>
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
                      </div>
                    </div>
                  </a>
                ))}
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

function PersonaCard({ turn }: { turn: Extract<Turn, { role: "assistant"; kind: "legacy" }> }) {
  const p = PERSONAS[turn.mode];
  const analogies = turn.ungrounded.filter((u) => u.kind === "analogy");
  const webs = turn.ungrounded.filter((u) => u.kind === "web");
  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.09)", borderRadius: 16, background: T.cardBg, overflow: "hidden" }}>
      <div style={{ padding: "22px 24px", display: "flex", flexDirection: "column", gap: 13 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 9, background: p.accentSoft, color: p.accent, display: "flex", alignItems: "center", justifyContent: "center" }}>{personaGlyph(turn.mode)}</div>
            <div style={{ lineHeight: 1.2 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{p.name}</div>
              <div style={{ fontSize: 11, color: T.muted }}>{p.role}</div>
            </div>
          </div>
          <div style={{ fontFamily: T.mono, fontSize: 10.5, color: T.muted, border: "1px solid rgba(255,255,255,0.12)", borderRadius: 20, padding: "5px 11px" }}>
            {turn.lane ? `Lane ${turn.lane}` : p.lane}
          </div>
        </div>

        {/* grounded */}
        {turn.grounded.length > 0 ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: T.grounded, fontFamily: T.mono }}>
              <Svg size={13}>
                <path d="M12 3l7 3v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />
                <path d="M9 12l2 2 4-4" />
              </Svg>
              grounded
            </div>
            {turn.grounded.map((g, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <div style={{ fontSize: 16, lineHeight: 1.55, color: "#e6e6e8" }}>{g.text}</div>
                <a href={g.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 8, alignSelf: "flex-start", background: "rgba(30,58,110,0.5)", border: "1px solid rgba(91,155,213,0.4)", color: "#a8c8f0", padding: "8px 13px", borderRadius: 10, fontSize: 12.5, fontWeight: 500 }}>
                  <Svg size={14} sw={1.8}>
                    <path d="M14 3v5h5" />
                    <path d="M6 3h8l5 5v11a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1z" />
                  </Svg>
                  OpenAlex · {g.cite}
                </a>
              </div>
            ))}
          </>
        ) : (
          <div style={{ fontSize: 13, color: T.faint, fontStyle: "italic" }}>
            No grounded works retrieved for this turn (set OPENALEX_API_KEY, or the query returned no hits).
          </div>
        )}
      </div>

      {/* ungrounded — the honesty split: label + subtle tint, NOT a red warning */}
      {analogies.map((u, i) => (
        <div key={`a${i}`} style={{ borderTop: `1px solid ${T.hair}`, background: "rgba(255,255,255,0.02)", padding: "14px 18px", display: "flex", flexDirection: "column", gap: 7 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, ...MONO_LABEL }}>
            <Svg size={13} sw={1.8}>
              <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
            </Svg>
            analogy · unproven
          </div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: "rgba(237,237,239,0.82)" }}>{u.text}</div>
        </div>
      ))}
      {webs.length > 0 && (
        <div style={{ borderTop: `1px solid ${T.hair}`, padding: "10px 18px", display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={MONO_LABEL}>web · unverified</div>
          {webs.map((u, i) => (
            <div key={`w${i}`} style={{ fontSize: 12.5, lineHeight: 1.5, color: "rgba(237,237,239,0.7)" }}>{u.text}</div>
          ))}
        </div>
      )}

      {/* Joe's trailing question — hands the leap back to the user */}
      {turn.tq && (
        <div style={{ borderTop: `1px solid ${T.hair}`, padding: "14px 18px", display: "flex", gap: 10, alignItems: "flex-start" }}>
          <div style={{ color: p.accent, flex: "none", paddingTop: 1 }}>
            <Svg size={16}>
              <path d="M9 10l-5 5 5 5" />
              <path d="M4 15h11a5 5 0 005-5V4" />
            </Svg>
          </div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>{turn.tq}</div>
        </div>
      )}
    </div>
  );
}
