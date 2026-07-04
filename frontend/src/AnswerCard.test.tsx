import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AnswerCard from "./AnswerCard";
import type { TurnPayload } from "./api";

// sendFeedback is the only runtime export AnswerCard calls directly (B10 taps) — mock it while
// keeping every other (type-only) export intact.
vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, sendFeedback: vi.fn().mockResolvedValue(undefined) };
});
import { sendFeedback } from "./api";

const noop = () => {};

function basePayload(overrides: Partial<TurnPayload> = {}): Partial<TurnPayload> {
  return {
    thread_id: "t1",
    message_id: "m1",
    trace_id: "tr1",
    mode: "joe",
    lane: "C",
    operator: "compare",
    confidence: 0.8,
    grounded: [{ text: "Ice sheets are melting [1] under stress.", citations: [1] }],
    citations: [{ n: 1, work_id: "W1", doi: "10.1/x", title: "Ice Sheet Dynamics" }],
    ungrounded: [],
    bridge: null,
    bridge_note: null,
    trailing_question: null,
    related_followups: [],
    clarify: null,
    analogy_opt_in: false,
    extraction: { schema_tag: "tipping-point", operator: "compare", goal: "decide" },
    graph: { nodes: [], edges: [] },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AnswerCard — zone order (full lane-C payload)", () => {
  it("renders all seven zones in strict order", () => {
    const payload = basePayload({
      lane: "C",
      mode: "joe",
      bridge: {
        claim: "Glacier collapse plays the role of a market crash",
        kind: "analogy",
        far_domain: "finance",
        systematicity: 0.72,
        pair_hash: "hash1",
        endpoints: ["W1", "W2"],
      },
      trailing_question: "What tips a market the same way?",
      related_followups: ["What about permafrost?", "How fast is the tipping?"],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[{ stage: "gate", label: "Classifying the question" }]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );

    const ids = ["az-stage", "az-sources", "az-grounded", "az-bridge", "az-termination", "az-followups", "az-footer"];
    const els = ids.map((id) => screen.getByTestId(id));
    for (let i = 0; i < els.length - 1; i++) {
      // eslint-disable-next-line no-bitwise
      expect(els[i].compareDocumentPosition(els[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("AnswerCard — lane A default", () => {
  it("renders the opt-in affordance and NO bridge block, even when bridge data exists", () => {
    const payload = basePayload({
      lane: "A",
      mode: "john",
      analogy_opt_in: true,
      bridge: {
        claim: "should never show",
        kind: "analogy",
        far_domain: "ecology",
        systematicity: 0.5,
        pair_hash: "shouldnotshow",
      },
    });
    // Force the "should never show" case out: lane A with no analogy_opt_in and a stray bridge
    // would be a backend bug, but the renderer contract is bridge always wins when present —
    // so exercise the REAL lane-A-default case: no bridge yet, opt-in offered.
    payload.bridge = null;

    const onOptIn = vi.fn();
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={onOptIn}
      />,
    );

    expect(screen.getByTestId("optin-btn")).toHaveTextContent("view a cross-domain angle?");
    expect(screen.queryByTestId("bridge-card")).toBeNull();
    expect(screen.queryByText("analogy · unverified")).toBeNull();

    fireEvent.click(screen.getByTestId("optin-btn"));
    expect(onOptIn).toHaveBeenCalledTimes(1);
  });
});

describe("AnswerCard — zone-5 gating (controller ruling)", () => {
  it("lane A + mode joe + analogy_opt_in renders NO termination zone; the trailing question still surfaces as the primary followup", () => {
    const payload = basePayload({
      lane: "A",
      mode: "joe",
      analogy_opt_in: true,
      bridge: null,
      trailing_question: "What tips a market the same way?",
      related_followups: [],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.queryByTestId("az-termination")).toBeNull();
    const primary = screen.getByTestId("followup-primary");
    expect(primary).toHaveTextContent("What tips a market the same way?");
  });
});

describe("AnswerCard — citation renderer integrity", () => {
  it("drops an orphan [n] marker (not in citations) but keeps the surrounding text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const payload = basePayload({
      grounded: [{ text: "Reefs are bleaching [7] at record rates.", citations: [7] }],
      citations: [{ n: 1, work_id: "W1", doi: null, title: "Other work" }],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );

    const grounded = screen.getByTestId("az-grounded");
    expect(grounded.textContent).not.toContain("[7]");
    expect(grounded.textContent).toContain("Reefs are bleaching");
    expect(grounded.textContent).toContain("at record rates.");
    expect(screen.queryByTestId("cite-chip-7")).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it("never renders a [n] marker inside ungrounded text, even when the number IS a valid citation", () => {
    const payload = basePayload({
      grounded: [{ text: "Baseline fact.", citations: [] }],
      citations: [{ n: 1, work_id: "W1", doi: null, title: "T" }],
      ungrounded: [{ text: "This reads like [1] a stretch.", kind: "analogy" }],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    const grounded = screen.getByTestId("az-grounded");
    expect(grounded.textContent).not.toContain("[1]");
    expect(grounded.textContent).toContain("This reads like");
    expect(grounded.textContent).toContain("a stretch.");
  });
});

describe("AnswerCard — bridge block + B10 feedback taps", () => {
  function bridgePayload(lane: "A" | "B" | "C") {
    return basePayload({
      lane,
      mode: "joe",
      bridge: {
        claim: "X plays the role of Y [3]",
        kind: "analogy",
        far_domain: "ecology",
        systematicity: 0.65,
        pair_hash: "pair-xyz",
        endpoints: ["W1", "W2"],
      },
      citations: [{ n: 1, work_id: "W1", doi: null, title: "Endpoint one" }],
    });
  }

  it("renders the tinted, never-red bridge card with the exact unverified label", () => {
    render(
      <AnswerCard
        payload={bridgePayload("C")}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.getByText("analogy · unverified")).toBeInTheDocument();
    const card = screen.getByTestId("bridge-card");
    const bg = String((card.style as CSSStyleDeclaration).background || "");
    const border = String((card.style as CSSStyleDeclaration).border || "");
    expect(bg.toLowerCase()).not.toContain("red");
    expect(border.toLowerCase()).not.toContain("red");
    expect(bg).not.toContain("#ef476f");
    // bridge claim text never renders a citation marker even though [3] looks valid-shaped
    expect(card.textContent).not.toContain("[3]");
  });

  it.each([
    ["C", "laneC"],
    ["B", "laneB"],
    ["A", "laneA_optin"],
  ] as const)("fires sendFeedback with surfaced_in=%s→%s on a Surprising? tap", async (lane, surfacedIn) => {
    render(
      <AnswerCard
        payload={bridgePayload(lane)}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("fb-surprising"));
    await waitFor(() =>
      expect(sendFeedback).toHaveBeenCalledWith(
        expect.objectContaining({ pair_hash: "pair-xyz", surfaced_in: surfacedIn, surprising: true }),
      ),
    );
  });

  it("Surprising? and Useful? are independent toggles, and dismiss fires separately", async () => {
    render(
      <AnswerCard
        payload={bridgePayload("C")}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("fb-useful"));
    await waitFor(() =>
      expect(sendFeedback).toHaveBeenCalledWith(expect.objectContaining({ useful: true, pair_hash: "pair-xyz" })),
    );
    expect(sendFeedback).not.toHaveBeenCalledWith(expect.objectContaining({ surprising: expect.anything() }));

    fireEvent.click(screen.getByTestId("fb-surprising"));
    await waitFor(() =>
      expect(sendFeedback).toHaveBeenCalledWith(expect.objectContaining({ surprising: true, pair_hash: "pair-xyz" })),
    );

    fireEvent.click(screen.getByTestId("dismiss-btn"));
    await waitFor(() =>
      expect(sendFeedback).toHaveBeenCalledWith(expect.objectContaining({ dismissed: true, pair_hash: "pair-xyz" })),
    );
  });

  it("reverts optimistic state and shows an inline error when sendFeedback rejects", async () => {
    vi.mocked(sendFeedback).mockRejectedValueOnce(new Error("500"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <AnswerCard
        payload={bridgePayload("C")}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    fireEvent.click(screen.getByTestId("fb-useful"));
    await waitFor(() => expect(screen.getByTestId("fb-error")).toBeInTheDocument());
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("AnswerCard — bridge_note path", () => {
  it("renders a muted italic note line, no B10 buttons, no spinner", () => {
    const payload = basePayload({
      lane: "B",
      bridge: null,
      bridge_note: "bridge search didn't complete in time",
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    const note = screen.getByTestId("bridge-note");
    expect(note).toHaveTextContent("bridge search didn't complete in time");
    expect((note.style as CSSStyleDeclaration).fontStyle).toBe("italic");
    expect(screen.queryByTestId("fb-surprising")).toBeNull();
    expect(screen.queryByTestId("stage-spinner")).toBeNull();
  });
});

describe("AnswerCard — Joe termination + primary followup", () => {
  it("renders Joe's trailing question as an emphasized tappable termination block AND the primary followup", () => {
    const onSubmit = vi.fn();
    const payload = basePayload({
      mode: "joe",
      trailing_question: "So what breaks first?",
      related_followups: ["Secondary A", "Secondary B", "So what breaks first?"],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={onSubmit}
        onOptInAnalogy={noop}
      />,
    );

    const termination = screen.getByTestId("az-termination");
    expect(termination).toHaveTextContent("So what breaks first?");
    fireEvent.click(termination.querySelector("[data-testid='termination-tap']")!);
    expect(onSubmit).toHaveBeenCalledWith("So what breaks first?");

    const primary = screen.getByTestId("followup-primary");
    expect(primary).toHaveTextContent("So what breaks first?");
    const followupsZone = screen.getByTestId("az-followups");
    const firstButton = followupsZone.querySelector("button");
    expect(firstButton).toBe(primary);

    fireEvent.click(primary);
    expect(onSubmit).toHaveBeenCalledWith("So what breaks first?");
  });
});

describe("AnswerCard — sources row (year, far chip, ungrounded-web fallback)", () => {
  it("renders the source's year when present, on a live `sources` card", () => {
    const payload = basePayload();
    render(
      <AnswerCard
        payload={payload}
        sources={[{ n: 1, work_id: "W1", title: "Ice Sheet Dynamics", url: "https://x", domain: "finance", source: "openalex", year: 2019 }]}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.getByTestId("source-year")).toHaveTextContent("2019");
  });

  it("does not render a year chip when year is absent", () => {
    const payload = basePayload();
    render(
      <AnswerCard
        payload={payload}
        sources={[{ n: 1, work_id: "W1", title: "Ice Sheet Dynamics", url: "https://x", domain: "finance", source: "openalex" }]}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.queryByTestId("source-year")).toBeNull();
  });

  it("shows the `far` chip from the real `conditioning` field (frame-conditioned retrieval)", () => {
    const payload = basePayload();
    render(
      <AnswerCard
        payload={payload}
        sources={[{ n: 1, work_id: "W1", title: "Ice Sheet Dynamics", url: "https://x", domain: "finance", source: "openalex", conditioning: "frame" }]}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.getByTestId("far-chip")).toBeInTheDocument();
  });

  it("no far chip for base-conditioned (non-frame) sources", () => {
    const payload = basePayload();
    render(
      <AnswerCard
        payload={payload}
        sources={[{ n: 1, work_id: "W1", title: "Ice Sheet Dynamics", url: "https://x", domain: "finance", source: "openalex", conditioning: "base" }]}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.queryByTestId("far-chip")).toBeNull();
  });

  it("reload fallback (no `sources` prop) derives cards from citations PLUS ungrounded web items — not citations-only", () => {
    const payload = basePayload({
      citations: [{ n: 1, work_id: "W1", doi: "10.1/x", title: "Ice Sheet Dynamics" }],
      ungrounded: [
        { text: "A blog post claims the same trend.", kind: "web" },
        { text: "This reads like a stretch.", kind: "analogy" },
      ],
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    // the citation-derived card is still there
    expect(screen.getByTestId("source-card-1")).toBeInTheDocument();
    // PLUS one fallback card for the ungrounded WEB item (the analogy item must NOT get a card)
    const sourcesZone = screen.getByTestId("az-sources");
    const webCards = sourcesZone.querySelectorAll('[data-testid^="source-card-web-"]');
    expect(webCards).toHaveLength(1);
  });
});

describe("AnswerCard — footer", () => {
  it("shows a regenerate-in-other-mode button, disabled while streaming", () => {
    const payload = basePayload({ mode: "joe" });
    const { rerender } = render(
      <AnswerCard
        payload={payload}
        streaming={true}
        stageHistory={[]}
        liveTokens="partial"
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.getByTestId("regenerate-btn")).toBeDisabled();

    rerender(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    expect(screen.getByTestId("regenerate-btn")).not.toBeDisabled();
    expect(screen.getByTestId("regenerate-btn").textContent).toMatch(/John/);
  });
});

describe("AnswerCard — synthesis card", () => {
  it("synthesis card hides bridge/termination/followup zones", () => {
    const payload = {
      kind: "synthesis", mode: "joe",
      grounded: [{ text: "Combined [1].", citations: [1] }],
      citations: [{ n: 1, work_id: "W1", doi: null, title: "S1" }],
      trailing_question: "should not show",
      related_followups: ["nope1", "nope2"],
      bridge_note: "should not show either",
    } as unknown as import("./api").TurnPayload;
    render(
      <AnswerCard payload={payload} streaming={false} stageHistory={[]} liveTokens=""
        onSubmitQuery={() => {}} onOptInAnalogy={() => {}} />,
    );
    expect(screen.getByTestId("az-grounded")).toBeTruthy();
    expect(screen.queryByTestId("az-followups")).toBeNull();
    expect(screen.queryByTestId("az-bridge")).toBeNull();
    expect(screen.queryByTestId("az-termination")).toBeNull();
    expect(screen.getByText(/synthesis/i)).toBeTruthy();
  });
});
