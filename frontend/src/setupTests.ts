import "@testing-library/jest-dom/vitest";

// jsdom implements neither of these. GraphPanel (ResizeObserver) and App's scroll-to-latest-turn
// effect (scrollIntoView) both call them unconditionally on mount, so any test that renders <App/>
// or <GraphPanel/> — first exercised end-to-end by reload.test.tsx — needs them stubbed globally.
if (typeof globalThis.ResizeObserver === "undefined") {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub;
}
if (typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = () => {};
}
