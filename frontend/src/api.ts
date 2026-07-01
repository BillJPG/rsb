export interface Grounded {
  text: string;
  work_id: string;
  cite: string;
  url?: string;
  domain?: string;
}
export interface Ungrounded {
  text: string;
  kind: "analogy" | "web";
}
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
export interface ChatResponse {
  thread_id: string;
  message_id: string;
  mode: "john" | "joe";
  lane?: string;
  operator?: string;
  confidence?: number;
  grounded: Grounded[];
  ungrounded: Ungrounded[];
  trailing_question?: string | null;
  graph: GraphData;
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

export const postChat = (body: {
  query: string;
  mode: "john" | "joe";
  provider?: string;
  model?: string;
  thread_id?: string;
}): Promise<ChatResponse> =>
  fetch("/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(J);

export interface StageEvent {
  event: "stage";
  stage: string;
  label: string;
}
export interface DoneEvent {
  event: "done";
  payload: ChatResponse;
}
export interface ErrorEvent {
  event: "error";
  message: string;
}
export type StreamEvent = StageEvent | DoneEvent | ErrorEvent;

// POST + SSE read (EventSource is GET-only, so we read the body stream ourselves).
export async function streamChat(
  body: { query: string; mode: "john" | "joe"; provider?: string; model?: string; thread_id?: string },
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

export const getProviders = (): Promise<{
  default: { provider: string; model: string };
  providers: ProviderInfo[];
}> => fetch("/providers").then(J);

export const getThreads = (): Promise<{ threads: ThreadRow[] }> =>
  fetch("/threads").then(J);

export const getGraph = (threadId?: string): Promise<GraphData> =>
  fetch(threadId ? `/graph?thread_id=${threadId}` : "/graph").then(J);

interface RawMessage {
  role: string;
  content?: string;
  grounded_json?: string;
  ungrounded_json?: string;
  trailing_question?: string | null;
  mode?: string;
  lane?: string;
}
export const getThread = (
  id: string,
): Promise<{ thread_id: string; messages: RawMessage[] }> =>
  fetch(`/threads/${id}`).then(J);
