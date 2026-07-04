// ── v2 contract (Phase 4 Task 2) ────────────────────────────────────────────────────────────────
// Types below mirror app/turn.py's `result` dict (== TurnPayload) and the SSE events app/stream.py
// serializes verbatim from turn.py's `_emit(...)` calls. Field names were verified against turn.py
// directly, NOT guessed from the design brief: the wire key for the grounded event's segments is
// `segments` (not `grounded`), bridge_note carries `bridge_note` (not `note`), and followups
// carries `related_followups` (not `followups`) — all three match turn.py's `_emit` calls and the
// `result` dict / TurnPayload field names 1:1.

export type Citation = { n: number; work_id: string; doi: string | null; title: string };
export type GroundedSegment = { text: string; citations: number[] };
export type Bridge = {
  claim: string;
  kind: "analogy";
  endpoints?: [string, string];
  far_domain: string;
  systematicity: number;
  pair_hash: string;
};
export type Followups = string[];
export type Clarify = { operator_options: string[]; goal_options: string[] } | null;

export type TurnPayload = {
  thread_id: string;
  message_id: string;
  trace_id: string;
  mode: string;
  lane: string;
  operator: string;
  confidence: number;
  grounded: GroundedSegment[];
  citations: Citation[];
  ungrounded: { text: string; kind: string }[];
  bridge: Bridge | null;
  bridge_note: string | null;
  trailing_question: string | null;
  related_followups: Followups;
  clarify: Clarify;
  analogy_opt_in: boolean;
  extraction: { schema_tag: string; operator: string; goal: string } | null;
  graph: unknown;
  kind?: string;
};

// The `sources` event's candidate cards. app/turn.py numbers candidates (synth.number_candidates)
// then emits exactly these eight keys per card (Task 5 added `year`/`conditioning` — both were
// already on every candidate dict, just dropped before emit):
//   _emit({"event": "sources", "sources": [{"n":..,"work_id":..,"title":..,"url":..,"domain":..,
//                                            "source":..,"year":..,"conditioning":..}, ...]})
// `n` is null for web candidates — only OpenAlex candidates carrying a work_id get numbered.
// `year`/`conditioning` are optional here (not just on the wire) so the many pre-Task-5 SourceCard
// literals in existing tests — written before either field existed — keep type-checking as-is.
export type SourceCard = {
  n: number | null;
  work_id: string | null;
  title: string | null;
  url: string | null;
  domain: string | null;
  source: string | null;
  year?: number | null;
  conditioning?: string | null;
};

// Every member is the EXACT shape app/turn.py's `_emit` calls produce. UNKNOWN event names (e.g. a
// server-added event this file predates) are still forwarded by `streamChat` below — the parser
// never switches on `event` before calling `onEvent`, so forward compat holds without needing an
// explicit catch-all member here.
export type StreamEvent =
  | { event: "stage"; stage: string; label: string; lane?: string; operator?: string; n?: number }
  | { event: "sources"; sources: SourceCard[] }
  | { event: "token"; text: string }
  | { event: "grounded"; segments: GroundedSegment[]; citations: Citation[] }
  | { event: "bridge"; bridge: Bridge }
  | { event: "bridge_note"; bridge_note: string }
  | { event: "termination"; mode: string; trailing_question: string | null }
  | { event: "followups"; related_followups: Followups }
  | { event: "done"; payload: TurnPayload }
  | { event: "error"; message: string };

export type ChatBody = {
  query: string;
  mode: "john" | "joe";
  provider?: string;
  model?: string;
  thread_id?: string;
  operator?: string;
  goal?: string;
  opt_in_analogy?: boolean;
};

export interface GNode {
  id: string;
  label: string;
  kind: string;
  domain?: string;
  work_id?: string;
  url?: string;
}
export interface GEdge {
  source: string;
  target: string;
  kind: string;
}
export interface GraphData {
  nodes: GNode[];
  edges: GEdge[];
}
export interface ProviderInfo {
  id: string;
  name: string;
  models: string[];
  has_key: boolean;
}
export interface ThreadRow {
  id: string;
  title: string;
  mode: string;
  created_at: string;
}

const J = async (r: Response) => {
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
};

// POST + SSE read (EventSource is GET-only, so we read the body stream ourselves). Transport is
// UNCHANGED from M0 — only the event typing changed. This function never inspects `event` before
// calling onEvent, so a server emitting an event name added after this file was written still
// reaches the caller (forward compat) instead of being silently dropped.
export async function streamChat(
  body: ChatBody,
  onEvent: (ev: StreamEvent) => void,
): Promise<void> {
  const r = await fetch("/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok || !r.body) throw new Error(`${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const line = frame.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      try {
        onEvent(JSON.parse(line.slice(5).trim()) as StreamEvent);
      } catch {
        // ignore partial/garbled frame
      }
    }
  }
}

// Task 7 seam (spec B11): re-render an existing turn in the other mode. 404 (message/trace/cached
// stage missing — see turn.regenerate's ValueError -> HTTPException(404) at the endpoint) surfaces
// as a thrown Error carrying the backend's `detail` message.
export async function regenerate(message_id: string, mode: string): Promise<TurnPayload> {
  const r = await fetch("/chat/regenerate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message_id, mode }),
  });
  if (!r.ok) {
    let msg = `${r.status}`;
    try {
      const errBody = await r.json();
      if (errBody && typeof errBody.detail === "string") msg = errBody.detail;
    } catch {
      // non-JSON error body — fall back to the status code
    }
    throw new Error(msg);
  }
  return r.json();
}

export type SurfacedIn = "laneC" | "laneB" | "laneA_optin" | "push";
export type FeedbackBody = {
  pair_hash: string;
  surfaced_in: SurfacedIn;
  mode?: string;
  surprising?: boolean;
  useful?: boolean;
  dismissed?: boolean;
};
export async function sendFeedback(body: FeedbackBody): Promise<void> {
  const r = await fetch("/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status}`);
}

export async function synthesizeThread(
  threadId: string,
  body?: { provider?: string; model?: string; mode?: string },
): Promise<TurnPayload> {
  const r = await fetch(`/threads/${threadId}/synthesize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

// ONE parser for `grounded_json` used everywhere it's read (thread reload, regenerate, etc — later
// tasks). Tolerates the v2 `{segments, citations}` shape, the pre-v2 flat-array shape (mapped to
// one segment per item with empty citations), and anything else (garbled/unrecognized rows) by
// degrading to empty — this never throws.
export function parseGroundedJson(
  raw: string | null | undefined,
): { segments: GroundedSegment[]; citations: Citation[] } {
  const empty = { segments: [] as GroundedSegment[], citations: [] as Citation[] };
  if (!raw) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn("parseGroundedJson: invalid JSON, returning empty", raw);
    return empty;
  }
  if (Array.isArray(parsed)) {
    // legacy pre-v2 rows: a flat array of grounded items — one segment per item, no citations
    return {
      segments: parsed.map((item): GroundedSegment => ({
        text: typeof item?.text === "string" ? item.text : "",
        citations: [],
      })),
      citations: [],
    };
  }
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).segments)) {
    const obj = parsed as { segments: GroundedSegment[]; citations?: unknown };
    return { segments: obj.segments, citations: Array.isArray(obj.citations) ? obj.citations : [] };
  }
  console.warn("parseGroundedJson: unrecognized shape, returning empty", raw);
  return empty;
}

export const getProviders = (): Promise<{
  default: { provider: string; model: string };
  providers: ProviderInfo[];
}> => fetch("/providers").then(J);

export const getThreads = (): Promise<{ threads: ThreadRow[] }> =>
  fetch("/threads").then(J);

export const getGraph = (threadId?: string): Promise<GraphData> =>
  fetch(threadId ? `/graph?thread_id=${threadId}` : "/graph").then(J);

export interface RawMessage {
  role: string;
  /** Task 6: /threads/{tid} passes these through so a RELOADED assistant card can regenerate —
   *  `id` is the message_id `api.regenerate` needs; `trace_id` mirrors the live TurnPayload shape. */
  id?: string;
  trace_id?: string | null;
  content?: string;
  grounded_json?: string | null;
  ungrounded_json?: string | null;
  bridge_json?: string | null;
  followups_json?: string | null;
  bridge_note?: string | null;
  trailing_question?: string | null;
  mode?: string;
  lane?: string;
  operator?: string;
  created_at?: string;
}
export const getThread = (
  id: string,
): Promise<{ thread_id: string; messages: RawMessage[] }> =>
  fetch(`/threads/${id}`).then(J);
