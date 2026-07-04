// Phase 4 Task 4: interactions — marker↔source highlight, clarify chips, regenerate-in-other-mode.
// AnswerCard.test.tsx owns the seven-zone render contract from Task 3; this file owns the NEW
// interactive behavior layered on top of it.
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AnswerCard from "./AnswerCard";
import type { SourceCard, TurnPayload } from "./api";

// `regenerate` is the only NEW runtime export this file's tests drive directly (the footer button
// calls it); `sendFeedback` is mocked too since AnswerCard always imports it, mirroring
// AnswerCard.test.tsx's mock shape so both files can't drift on how the module is faked.
vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    sendFeedback: vi.fn().mockResolvedValue(undefined),
    regenerate: vi.fn(),
  };
});
import { regenerate } from "./api";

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

// ── marker ↔ source two-way highlight ──────────────────────────────────────────────────────────

describe("AnswerCard — marker↔source two-way highlight", () => {
  it("tapping a citation marker highlights the matching source card; tapping the SAME marker again clears it", () => {
    const payload = basePayload();
    const sources: SourceCard[] = [
      { n: 1, work_id: "W1", title: "Ice Sheet Dynamics", url: "https://x", domain: null, source: "openalex" },
    ];
    render(
      <AnswerCard
        payload={payload}
        sources={sources}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );
    const marker = screen.getByTestId("cite-chip-1");
    const card = screen.getByTestId("source-card-1");
    expect(card).toHaveAttribute("data-selected", "false");
    expect(marker).toHaveAttribute("data-selected", "false");

    fireEvent.click(marker);
    expect(card).toHaveAttribute("data-selected", "true");
    expect(marker).toHaveAttribute("data-selected", "true");

    fireEvent.click(marker);
    expect(card).toHaveAttribute("data-selected", "false");
    expect(marker).toHaveAttribute("data-selected", "false");
  });

  it("tapping a source card highlights ALL of its markers; selecting a different source clears the previous highlight", () => {
    const payload = basePayload({
      grounded: [
        { text: "First mention [2].", citations: [2] },
        { text: "Second mention [2] and other [1].", citations: [1, 2] },
      ],
      citations: [
        { n: 1, work_id: "W1", doi: null, title: "Other work" },
        { n: 2, work_id: "W2", doi: null, title: "Second work" },
      ],
    });
    const sources: SourceCard[] = [
      { n: 1, work_id: "W1", title: "Other work", url: null, domain: null, source: "openalex" },
      { n: 2, work_id: "W2", title: "Second work", url: null, domain: null, source: "openalex" },
    ];
    render(
      <AnswerCard
        payload={payload}
        sources={sources}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
      />,
    );

    fireEvent.click(screen.getByTestId("source-card-2"));
    const markers2 = screen.getAllByTestId("cite-chip-2");
    expect(markers2).toHaveLength(2);
    markers2.forEach((m) => expect(m).toHaveAttribute("data-selected", "true"));
    expect(screen.getByTestId("cite-chip-1")).toHaveAttribute("data-selected", "false");
    expect(screen.getByTestId("source-card-2")).toHaveAttribute("data-selected", "true");

    fireEvent.click(screen.getByTestId("source-card-1"));
    screen.getAllByTestId("cite-chip-2").forEach((m) => expect(m).toHaveAttribute("data-selected", "false"));
    expect(screen.getByTestId("cite-chip-1")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("source-card-2")).toHaveAttribute("data-selected", "false");
    expect(screen.getByTestId("source-card-1")).toHaveAttribute("data-selected", "true");
  });
});

// ── F3 ruling (Task 6): second tap on an already-selected marker opens provenance ─────────────────

describe("AnswerCard — F3 ruling: second tap on an already-selected marker opens provenance", () => {
  it("first tap only highlights (no onOpenProvenance call); second tap on the SAME already-selected marker calls onOpenProvenance(n) and keeps the highlight", () => {
    const onOpenProvenance = vi.fn();
    const payload = basePayload();
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onOpenProvenance={onOpenProvenance}
      />,
    );
    const marker = screen.getByTestId("cite-chip-1");

    fireEvent.click(marker);
    expect(marker).toHaveAttribute("data-selected", "true");
    expect(onOpenProvenance).not.toHaveBeenCalled();

    fireEvent.click(marker);
    expect(onOpenProvenance).toHaveBeenCalledWith(1);
    expect(marker).toHaveAttribute("data-selected", "true");
  });

  it("without onOpenProvenance wired, a second tap on the same marker falls back to clearing the highlight (unchanged legacy behavior)", () => {
    const payload = basePayload();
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
    const marker = screen.getByTestId("cite-chip-1");
    fireEvent.click(marker);
    expect(marker).toHaveAttribute("data-selected", "true");
    fireEvent.click(marker);
    expect(marker).toHaveAttribute("data-selected", "false");
  });
});

// ── clarify chips ───────────────────────────────────────────────────────────────────────────────

describe("AnswerCard — clarify chips", () => {
  it("renders operator (primary) and goal (secondary) chips from payload.clarify; a tap resubmits and hides the row", () => {
    const onClarify = vi.fn();
    const payload = basePayload({
      clarify: { operator_options: ["compare", "explain"], goal_options: ["decide", "understand"] },
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onClarify={onClarify}
      />,
    );
    expect(screen.getByTestId("clarify-operator-0")).toHaveTextContent("compare");
    expect(screen.getByTestId("clarify-operator-1")).toHaveTextContent("explain");
    expect(screen.getByTestId("clarify-goal-0")).toHaveTextContent("decide");

    fireEvent.click(screen.getByTestId("clarify-operator-1"));
    expect(onClarify).toHaveBeenCalledWith("explain", undefined);
    expect(screen.queryByTestId("az-clarify")).toBeNull();
  });

  it("a goal-chip tap resubmits with goal set (not operator)", () => {
    const onClarify = vi.fn();
    const payload = basePayload({
      clarify: { operator_options: ["compare"], goal_options: ["decide"] },
    });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onClarify={onClarify}
      />,
    );
    fireEvent.click(screen.getByTestId("clarify-goal-0"));
    expect(onClarify).toHaveBeenCalledWith(undefined, "decide");
  });

  it("never renders anything but operator/goal chips — no schema affordance is invented", () => {
    const payload = basePayload({ clarify: { operator_options: ["compare"], goal_options: [] } });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onClarify={noop}
      />,
    );
    const zone = screen.getByTestId("az-clarify");
    const buttons = zone.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((b) => {
      expect(b.getAttribute("data-testid")).toMatch(/^clarify-(operator|goal)-\d+$/);
    });
  });

  it("does not render the clarify row while streaming, or when clarify is absent", () => {
    const streamingPayload = basePayload({ clarify: { operator_options: ["compare"], goal_options: [] } });
    const { rerender } = render(
      <AnswerCard
        payload={streamingPayload}
        streaming={true}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onClarify={noop}
      />,
    );
    expect(screen.queryByTestId("az-clarify")).toBeNull();

    rerender(
      <AnswerCard
        payload={basePayload({ clarify: null })}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onClarify={noop}
      />,
    );
    expect(screen.queryByTestId("az-clarify")).toBeNull();
  });
});

// ── regenerate-in-other-mode ────────────────────────────────────────────────────────────────────

function johnPayload(): TurnPayload {
  return {
    thread_id: "t1",
    message_id: "m2",
    trace_id: "tr2",
    mode: "john",
    lane: "C",
    operator: "compare",
    confidence: 0.7,
    grounded: [{ text: "Regenerated answer.", citations: [] }],
    citations: [],
    ungrounded: [],
    // Non-null on purpose: locks in that the appended card renders the NEW payload's own bridge
    // (not the original card's, and not dropped in transit).
    bridge: {
      claim: "Regenerated bridge claim",
      kind: "analogy",
      far_domain: "ecology",
      systematicity: 0.5,
      pair_hash: "regen-pair",
    },
    bridge_note: null,
    trailing_question: null,
    related_followups: [],
    clarify: null,
    analogy_opt_in: false,
    extraction: null,
    graph: { nodes: [], edges: [] },
  };
}

describe("AnswerCard — regenerate in other mode", () => {
  it("calls api.regenerate(message_id, otherMode), disables the button while in flight, and hands the new payload up via onRegenerated", async () => {
    let resolveFn!: (v: TurnPayload) => void;
    vi.mocked(regenerate).mockReturnValueOnce(
      new Promise((res) => {
        resolveFn = res;
      }),
    );
    const onRegenerated = vi.fn();
    const payload = basePayload({ mode: "joe", message_id: "m1" });
    render(
      <AnswerCard
        payload={payload}
        streaming={false}
        stageHistory={[]}
        liveTokens=""
        onSubmitQuery={noop}
        onOptInAnalogy={noop}
        onRegenerated={onRegenerated}
      />,
    );
    const btn = screen.getByTestId("regenerate-btn");
    fireEvent.click(btn);
    expect(regenerate).toHaveBeenCalledWith("m1", "john");
    expect(btn).toBeDisabled();

    resolveFn(johnPayload());
    await waitFor(() => expect(onRegenerated).toHaveBeenCalledWith(johnPayload()));
    await waitFor(() => expect(btn).not.toBeDisabled());
  });

  it("shows an inline error and re-enables the button when regenerate rejects", async () => {
    vi.mocked(regenerate).mockRejectedValueOnce(new Error("assistant message not found: m1"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = basePayload({ mode: "joe", message_id: "m1" });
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
    fireEvent.click(screen.getByTestId("regenerate-btn"));
    await waitFor(() =>
      expect(screen.getByTestId("regenerate-error")).toHaveTextContent("assistant message not found: m1"),
    );
    expect(screen.getByTestId("regenerate-btn")).not.toBeDisabled();
    expect(errSpy).toHaveBeenCalled();
  });

  it("appends a new card rather than overwriting the original — the flipped mode's chip shows only on the new card", async () => {
    vi.mocked(regenerate).mockResolvedValueOnce(johnPayload());

    function Harness() {
      const [payloads, setPayloads] = useState<Partial<TurnPayload>[]>([
        basePayload({ mode: "joe", message_id: "m1" }),
      ]);
      return (
        <>
          {payloads.map((p, i) => (
            <AnswerCard
              key={i}
              payload={p}
              streaming={false}
              stageHistory={[]}
              liveTokens=""
              onSubmitQuery={noop}
              onOptInAnalogy={noop}
              onRegenerated={(next) => setPayloads((ps) => [...ps, next])}
            />
          ))}
        </>
      );
    }

    render(<Harness />);
    expect(screen.getAllByTestId("az-footer")).toHaveLength(1);

    fireEvent.click(screen.getAllByTestId("regenerate-btn")[0]);
    await waitFor(() => expect(screen.getAllByTestId("az-footer")).toHaveLength(2));

    // original card (mode joe, bridge: null) has no oracle chip and no bridge card; the appended
    // card (mode john) carries its OWN full payload, including its own bridge.
    expect(screen.getAllByTestId("mode-chip-oracle")).toHaveLength(1);
    expect(screen.getAllByTestId("bridge-card")).toHaveLength(1);
    expect(screen.getByTestId("bridge-card")).toHaveTextContent("Regenerated bridge claim");
  });
});
