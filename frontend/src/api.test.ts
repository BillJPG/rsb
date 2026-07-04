import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  streamChat,
  regenerate,
  sendFeedback,
  synthesizeThread,
  parseGroundedJson,
  type StreamEvent,
  type TurnPayload,
} from "./api";

// ── helpers ──────────────────────────────────────────────────────────────────────────────────────

/** Build a fetch-like Response whose body streams the given SSE frames (one `data:` line each). */
function sseResponse(events: unknown[], opts: { chunked?: boolean } = {}): Response {
  const frames = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  const enc = new TextEncoder();
  const bytes = enc.encode(frames);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (opts.chunked) {
        // dribble one byte at a time to exercise the reader's buffering across chunk boundaries
        for (const b of bytes) controller.enqueue(new Uint8Array([b]));
      } else {
        controller.enqueue(bytes);
      }
      controller.close();
    },
  });
  return { ok: true, body: stream } as unknown as Response;
}

function jsonResponse(body: unknown, ok: boolean, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

const turnPayload: TurnPayload = {
  thread_id: "t1",
  message_id: "m1",
  trace_id: "tr1",
  mode: "joe",
  lane: "B",
  operator: "compare",
  confidence: 0.9,
  grounded: [{ text: "seg one [1]", citations: [1] }],
  citations: [{ n: 1, work_id: "W1", doi: null, title: "Title" }],
  ungrounded: [{ text: "an analogy", kind: "analogy" }],
  bridge: null,
  bridge_note: null,
  trailing_question: "Where else?",
  related_followups: ["a", "b", "c"],
  clarify: null,
  analogy_opt_in: false,
  extraction: { schema_tag: "tag", operator: "compare", goal: "goal" },
  graph: { nodes: [], edges: [] },
};

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ── streamChat: SSE line parsing per event type ─────────────────────────────────────────────────

describe("streamChat", () => {
  it("parses each backend event type with the ACTUAL wire keys (verified against app/turn.py)", async () => {
    const events: StreamEvent[] = [
      { event: "stage", stage: "gate", label: "Classifying the question" },
      {
        event: "sources",
        sources: [
          { n: 1, work_id: "W1", title: "Title", url: "https://x", domain: "cs", source: "openalex" },
          { n: null, work_id: null, title: "Web hit", url: "https://y", domain: null, source: "web" },
        ],
      },
      { event: "token", text: "Hello " },
      {
        event: "grounded",
        segments: [{ text: "seg one [1]", citations: [1] }],
        citations: [{ n: 1, work_id: "W1", doi: null, title: "Title" }],
      },
      {
        event: "bridge",
        bridge: {
          claim: "X plays the role of Y",
          kind: "analogy",
          far_domain: "ecology",
          systematicity: 0.8,
          pair_hash: "abc123",
          endpoints: ["W1", "W2"],
        },
      },
      { event: "bridge_note", bridge_note: "bridge search didn't complete" },
      { event: "termination", mode: "joe", trailing_question: "Where else?" },
      { event: "followups", related_followups: ["a", "b", "c"] },
      { event: "done", payload: turnPayload },
      { event: "error", message: "boom" },
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse(events)));

    const received: StreamEvent[] = [];
    await streamChat({ query: "q", mode: "joe" }, (ev) => received.push(ev));

    expect(received).toEqual(events);
  });

  it("passes unknown/forward-compat event names through unchanged and never throws", async () => {
    const weird = { event: "future_event", payload: { nested: { x: 1 } }, weird: "data" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([weird])));

    const received: unknown[] = [];
    await expect(
      streamChat({ query: "q", mode: "joe" }, (ev) => received.push(ev)),
    ).resolves.toBeUndefined();

    expect(received).toEqual([weird]);
  });

  it("reassembles frames split across arbitrary chunk boundaries", async () => {
    const events: StreamEvent[] = [
      { event: "token", text: "a" },
      { event: "token", text: "b" },
      { event: "done", payload: turnPayload },
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse(events, { chunked: true })));

    const received: StreamEvent[] = [];
    await streamChat({ query: "q", mode: "joe" }, (ev) => received.push(ev));

    expect(received).toEqual(events);
  });

  it("throws when the response is not ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, body: null }));
    await expect(streamChat({ query: "q", mode: "joe" }, () => {})).rejects.toThrow("500");
  });

  it("sends operator/goal/opt_in_analogy in the POST body (ChatBody v2 fields)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([{ event: "done", payload: turnPayload }]));
    vi.stubGlobal("fetch", fetchMock);

    await streamChat(
      { query: "q", mode: "john", operator: "compare", goal: "decide", opt_in_analogy: true },
      () => {},
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/chat/stream",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          query: "q",
          mode: "john",
          operator: "compare",
          goal: "decide",
          opt_in_analogy: true,
        }),
      }),
    );
  });
});

// ── parseGroundedJson: old/new/garbage tolerance ────────────────────────────────────────────────

describe("parseGroundedJson", () => {
  it("parses the v2 {segments, citations} shape as-is", () => {
    const shape = {
      segments: [{ text: "hi [1]", citations: [1] }],
      citations: [{ n: 1, work_id: "W1", doi: null, title: "T" }],
    };
    expect(parseGroundedJson(JSON.stringify(shape))).toEqual(shape);
  });

  it("maps the legacy flat-array shape to one segment per item with empty citations", () => {
    const legacy = [{ text: "old one" }, { text: "old two" }];
    expect(parseGroundedJson(JSON.stringify(legacy))).toEqual({
      segments: [
        { text: "old one", citations: [] },
        { text: "old two", citations: [] },
      ],
      citations: [],
    });
  });

  it("degrades citations to [] when the v2 shape's citations field is not an array (e.g. a string)", () => {
    const shape = { segments: [{ text: "hi [1]", citations: [1] }], citations: "oops-not-an-array" };
    expect(parseGroundedJson(JSON.stringify(shape))).toEqual({
      segments: [{ text: "hi [1]", citations: [1] }],
      citations: [],
    });
  });

  it("returns empty and warns on malformed JSON", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseGroundedJson("{not json")).toEqual({ segments: [], citations: [] });
    expect(warn).toHaveBeenCalled();
  });

  it("returns empty and warns on well-formed JSON with an unrecognized shape", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseGroundedJson(JSON.stringify({ foo: "bar" }))).toEqual({ segments: [], citations: [] });
    expect(warn).toHaveBeenCalled();
  });

  it("returns empty without warning for null/undefined/empty input (not-yet-written rows)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseGroundedJson(null)).toEqual({ segments: [], citations: [] });
    expect(parseGroundedJson(undefined)).toEqual({ segments: [], citations: [] });
    expect(parseGroundedJson("")).toEqual({ segments: [], citations: [] });
    expect(warn).not.toHaveBeenCalled();
  });
});

// ── sendFeedback: body shape ─────────────────────────────────────────────────────────────────────

describe("sendFeedback", () => {
  it("POSTs exactly the given fields to /feedback", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: "f1" }, true));
    vi.stubGlobal("fetch", fetchMock);

    await sendFeedback({ pair_hash: "p1", surfaced_in: "laneC", useful: true });

    expect(fetchMock).toHaveBeenCalledWith(
      "/feedback",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pair_hash: "p1", surfaced_in: "laneC", useful: true }),
      }),
    );
  });

  it("throws on a non-ok response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 500)));
    await expect(sendFeedback({ pair_hash: "p1", surfaced_in: "push" })).rejects.toThrow("500");
  });
});

// ── regenerate: success + 404 ────────────────────────────────────────────────────────────────────

describe("regenerate", () => {
  it("resolves with the TurnPayload on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(turnPayload, true)));
    await expect(regenerate("m1", "john")).resolves.toEqual(turnPayload);
  });

  it("throws an Error carrying the backend's detail message on 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ detail: "assistant message not found: m1" }, false, 404)),
    );
    await expect(regenerate("m1", "john")).rejects.toThrow("assistant message not found: m1");
  });

  it("falls back to the status code when the error body isn't JSON", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => { throw new SyntaxError("not json"); },
    } as unknown as Response));
    await expect(regenerate("m1", "john")).rejects.toThrow("502");
  });
});

// ── synthesizeThread: POST to thread endpoint and return payload ───────────────────────────────

describe("synthesizeThread", () => {
  it("synthesizeThread POSTs to the thread endpoint and returns the payload", async () => {
    const payload = { thread_id: "t1", kind: "synthesis", mode: "joe", grounded: [], citations: [] } as unknown as TurnPayload;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => payload });
    vi.stubGlobal("fetch", fetchMock);
    const out = await synthesizeThread("t1", { provider: "ollama" });
    expect(fetchMock).toHaveBeenCalledWith("/threads/t1/synthesize", expect.objectContaining({ method: "POST" }));
    expect(out.kind).toBe("synthesis");
    vi.unstubAllGlobals();
  });
});
