// frontend/src/synthesize.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "./App";

vi.mock("./GraphPanel", () => ({ default: () => <div data-testid="graph-stub" /> }));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getProviders: vi.fn().mockResolvedValue({
      default: { provider: "ollama", model: "m1" },
      providers: [{ id: "ollama", name: "Ollama", models: ["m1"], has_key: true }],
    }),
    getThreads: vi.fn().mockResolvedValue({ threads: [{ id: "t1", title: "T", mode: "joe", created_at: "2026-01-01" }] }),
    getThread: vi.fn().mockResolvedValue({
      thread_id: "t1",
      messages: [
        { role: "user", content: "q1" },
        { role: "assistant", id: "m1", grounded_json: JSON.stringify({ segments: [{ text: "A [1].", citations: [1] }], citations: [{ n: 1, work_id: "W1", doi: null, title: "S1" }] }), mode: "joe", lane: "A", created_at: "2026-01-01T00:00:00" },
        { role: "user", content: "q2" },
        { role: "assistant", id: "m2", grounded_json: JSON.stringify({ segments: [{ text: "B [1].", citations: [1] }], citations: [{ n: 1, work_id: "W2", doi: null, title: "S2" }] }), mode: "joe", lane: "A", created_at: "2026-01-01T00:01:00" },
      ],
    }),
    getGraph: vi.fn().mockResolvedValue({ nodes: [], edges: [] }),
    synthesizeThread: vi.fn().mockResolvedValue({
      thread_id: "t1", kind: "synthesis", mode: "joe",
      grounded: [{ text: "Combined answer [1][2].", citations: [1, 2] }],
      citations: [{ n: 1, work_id: "W1", doi: null, title: "S1" }, { n: 2, work_id: "W2", doi: null, title: "S2" }],
    }),
  };
});
import { synthesizeThread } from "./api";

describe("synthesize thread", () => {
  it("shows the button after >=2 assistant turns and appends a synthesis card on click", async () => {
    render(<App />);
    fireEvent.click(await screen.findByText("T"));  // load thread t1
    const btn = await screen.findByTestId("synthesize-thread-btn");
    fireEvent.click(btn);
    await waitFor(() => expect(synthesizeThread).toHaveBeenCalledWith("t1", expect.any(Object)));
    expect(await screen.findByText(/Combined answer/)).toBeTruthy();
  });
});
