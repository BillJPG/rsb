// Phase 4 Task 5 (spec F3): the provenance panel. A dumb display component — App.tsx resolves the
// target (title/doi/year/url/workId) and the cited-by list from whatever state it actually has
// (citations, source cards, graph nodes); this component only renders what it's handed. Keeping it
// dumb makes "no dead chips" trivially testable: ANY target — even one missing every optional field
// — must still render a title-only panel, never crash, never show a broken/empty-looking chip.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import Provenance from "./Provenance";

const noop = () => {};

describe("Provenance panel", () => {
  it("shows title, DOI link, and the cited-by segment list for a fully-resolved target", () => {
    render(
      <Provenance
        target={{ workId: "W1", title: "Ice Sheet Dynamics", doi: "10.1/x", year: 2019, url: "https://x" }}
        citedBy={["Ice sheets are melting under stress.", "A second claim leans on the same work."]}
        onShowInGraph={noop}
      />,
    );
    expect(screen.getByTestId("prov-title")).toHaveTextContent("Ice Sheet Dynamics");
    expect(screen.getByTestId("prov-year")).toHaveTextContent("2019");
    const doiLink = screen.getByTestId("prov-doi-link");
    expect(doiLink).toHaveAttribute("href", "https://doi.org/10.1/x");
    expect(screen.getByTestId("prov-cited-by-item-0")).toHaveTextContent("Ice sheets are melting");
    expect(screen.getByTestId("prov-cited-by-item-1")).toHaveTextContent("A second claim");
  });

  it('"show in graph" calls onShowInGraph with the target\'s workId', () => {
    const onShowInGraph = vi.fn();
    render(
      <Provenance
        target={{ workId: "W1", title: "Ice Sheet Dynamics", doi: null, year: null, url: null }}
        citedBy={[]}
        onShowInGraph={onShowInGraph}
      />,
    );
    fireEvent.click(screen.getByTestId("prov-show-in-graph"));
    expect(onShowInGraph).toHaveBeenCalledWith("W1");
  });

  it("no dead chips: a citation with no matching source card (no doi/year/url, no cited-by) still opens a title-only panel — never crashes", () => {
    render(
      <Provenance
        target={{ workId: "W2", title: "Untitled Orphan Work", doi: null, year: null, url: null }}
        citedBy={[]}
        onShowInGraph={noop}
      />,
    );
    expect(screen.getByTestId("prov-title")).toHaveTextContent("Untitled Orphan Work");
    expect(screen.queryByTestId("prov-year")).toBeNull();
    expect(screen.queryByTestId("prov-doi-link")).toBeNull();
    expect(screen.getByTestId("prov-no-doi")).toBeInTheDocument();
    expect(screen.getByTestId("prov-cited-by-empty")).toBeInTheDocument();
    // still resolvable — the show-in-graph affordance is present, not a dead end
    expect(screen.getByTestId("prov-show-in-graph")).toBeInTheDocument();
  });

  it("renders no show-in-graph affordance when the target has no workId at all", () => {
    render(
      <Provenance
        target={{ workId: null, title: "Plain web mention", doi: null, year: null, url: null }}
        citedBy={[]}
        onShowInGraph={noop}
      />,
    );
    expect(screen.getByTestId("prov-title")).toHaveTextContent("Plain web mention");
    expect(screen.queryByTestId("prov-show-in-graph")).toBeNull();
  });
});
