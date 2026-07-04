// Phase 4 Task 5: thread reload must build the SAME v2 AnswerCard shape a live turn builds — via
// parseGroundedJson, the ONE parser that already tolerates old/new/garbage grounded_json shapes
// (Task 2). Before this file, App.tsx's loadThread raw-parsed grounded_json and rendered a
// completely different (legacy PersonaCard) shape, so a v2 row reloaded with ZERO segments and no
// bridge at all — this file locks in the fix.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import App from "./App";

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    sendFeedback: vi.fn().mockResolvedValue(undefined),
    regenerate: vi.fn().mockResolvedValue({ thread_id: "t1", message_id: "new1", trace_id: "tr-new", mode: "john", lane: "C", operator: "compare", confidence: 0.8, grounded: [], citations: [], ungrounded: [], bridge: null, bridge_note: null, trailing_question: null, related_followups: [], clarify: null, analogy_opt_in: false, extraction: null, graph: { nodes: [], edges: [] } }),
  };
});
import { sendFeedback, regenerate } from "./api";

// react-force-graph-2d drives an actual <canvas> 2D context, which jsdom doesn't implement (it
// throws deep inside the force-graph/kapsule internals, not something this app owns or can
// polyfill sanely). This test's job is App.tsx's reload + legend + node-click-wiring logic — the
// legend is a SIBLING of GraphPanel in App.tsx, and `onSelect` is a plain prop callback — neither
// needs the real canvas, so stubbing GraphPanel out (with a button per node standing in for a real
// canvas click) keeps the test meaningful without fighting jsdom's canvas gap.
vi.mock("./GraphPanel", () => ({
  default: ({ graph, onSelect }: { graph: { nodes: { id: string }[] }; onSelect: (n: unknown) => void }) => (
    <div data-testid="graph-panel-stub">
      {graph.nodes.length} nodes
      {graph.nodes.map((n) => (
        <button key={n.id} data-testid={`graph-node-${n.id}`} onClick={() => onSelect(n)}>
          {n.id}
        </button>
      ))}
    </div>
  ),
}));

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const PROVIDERS = {
  default: { provider: "ollama", model: "m1" },
  providers: [{ id: "ollama", name: "Ollama", models: ["m1"], has_key: true }],
};

const THREADS = {
  threads: [{ id: "t1", title: "Reefs vs markets", mode: "joe", created_at: "2026-01-01T00:00:00Z" }],
};

const THREAD_DETAIL = {
  thread_id: "t1",
  messages: [
    { role: "user", content: "Do reefs collapse like markets?" },
    {
      role: "assistant",
      id: "msg-v2-1",
      trace_id: "trace-v2-1",
      grounded_json: JSON.stringify({
        segments: [{ text: "Reefs bleach under thermal stress [1].", citations: [1] }],
        citations: [{ n: 1, work_id: "W1", doi: "10.1/x", title: "Reef Stress Study" }],
      }),
      ungrounded_json: JSON.stringify([]),
      bridge_json: JSON.stringify({
        claim: "Reef collapse plays the role of a market crash",
        kind: "analogy",
        far_domain: "finance",
        systematicity: 0.7,
        pair_hash: "pair-reload-1",
        endpoints: ["W1"],
      }),
      followups_json: JSON.stringify(["What about permafrost?"]),
      bridge_note: null,
      trailing_question: "Where else does threshold collapse show up?",
      mode: "joe",
      lane: "C",
      operator: "compare",
      created_at: "2026-01-01T00:01:00Z",
    },
    { role: "user", content: "What about an old-shape row?" },
    {
      role: "assistant",
      // OLD (pre-v2) shape: grounded_json is a flat array; no bridge_json/followups_json ever
      // existed on rows this old.
      grounded_json: JSON.stringify([{ text: "Legacy grounded fact." }]),
      ungrounded_json: null,
      bridge_json: null,
      followups_json: null,
      bridge_note: null,
      trailing_question: null,
      mode: "joe",
      lane: "C",
      operator: "compare",
      created_at: "2026-01-01T00:02:00Z",
    },
  ],
};

const GRAPH = {
  nodes: [
    { id: "t1:W1", label: "Reef Stress Study", kind: "work", domain: "public health", work_id: "W1", url: "https://x" },
  ],
  edges: [],
};

function mockFetch() {
  const fn = vi.fn((url: string) => {
    if (url === "/providers") return Promise.resolve(jsonResponse(PROVIDERS));
    if (url === "/threads") return Promise.resolve(jsonResponse(THREADS));
    if (url.startsWith("/threads/")) return Promise.resolve(jsonResponse(THREAD_DETAIL));
    if (url.startsWith("/graph")) return Promise.resolve(jsonResponse(GRAPH));
    throw new Error(`unmocked fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("thread reload", () => {
  it("renders a v2 row as a full AnswerCard (grounded + bridge) with live B10 taps using the row's own lane, and an old-shape row alongside it without crashing", async () => {
    mockFetch();
    render(<App />);

    const threadItem = await screen.findByText("Reefs vs markets");
    fireEvent.click(threadItem);

    // v2 row: grounded prose rendered from parseGroundedJson, not the legacy renderer.
    await screen.findByText(/Reefs bleach under thermal stress/);
    expect(screen.getByTestId("cite-chip-1")).toBeInTheDocument();

    // bridge card round-tripped from bridge_json, with a working B10 tap using the ROW's lane
    // (lane "C" -> surfaced_in "laneC"), not whatever the live default would have been.
    const bridgeCard = screen.getByTestId("bridge-card");
    fireEvent.click(within(bridgeCard).getByTestId("fb-surprising"));
    await waitFor(() =>
      expect(sendFeedback).toHaveBeenCalledWith(
        expect.objectContaining({ pair_hash: "pair-reload-1", surfaced_in: "laneC", surprising: true }),
      ),
    );

    // old-shape row: renders (via parseGroundedJson's array-tolerance) without throwing.
    expect(screen.getByText("Legacy grounded fact.")).toBeInTheDocument();
  });

  it("Task 6: the regenerate button on a RELOADED assistant card is live and calls api.regenerate with the row's own id", async () => {
    mockFetch();
    render(<App />);

    fireEvent.click(await screen.findByText("Reefs vs markets"));
    await screen.findByText(/Reefs bleach under thermal stress/);

    // Two assistant cards reload (the v2 row + the legacy row) — each gets its own regenerate
    // button; the v2 row's (first) is live (has an id), the legacy row's stays disabled (no id).
    const regenBtns = screen.getAllByTestId("regenerate-btn");
    const [v2RegenBtn, legacyRegenBtn] = regenBtns;
    expect(v2RegenBtn).not.toBeDisabled();
    expect(legacyRegenBtn).toBeDisabled();
    fireEvent.click(v2RegenBtn);
    await waitFor(() => expect(regenerate).toHaveBeenCalledWith("msg-v2-1", "john"));
  });

  it("F5: clicking a work node in the graph opens its provenance panel (title + show-in-graph)", async () => {
    mockFetch();
    render(<App />);

    fireEvent.click(await screen.findByText("Reefs vs markets"));
    await screen.findByText(/Reefs bleach under thermal stress/);

    fireEvent.click(screen.getByTestId("graph-node-t1:W1"));

    const panel = await screen.findByTestId("provenance-panel");
    expect(within(panel).getByTestId("prov-title")).toHaveTextContent("Reef Stress Study");
    expect(within(panel).getByTestId("prov-show-in-graph")).toBeInTheDocument();
  });

  it("derives the graph legend from the actual payload domains, not a hardcoded finance/ecology pair", async () => {
    mockFetch();
    render(<App />);

    const threadItem = await screen.findByText("Reefs vs markets");
    fireEvent.click(threadItem);
    await screen.findByText(/Reefs bleach under thermal stress/);

    const legend = await screen.findByTestId("graph-legend");
    await waitFor(() => expect(within(legend).getByText("public health")).toBeInTheDocument());
    expect(within(legend).queryByText("finance")).toBeNull();
    expect(within(legend).queryByText("ecology")).toBeNull();
  });
});
