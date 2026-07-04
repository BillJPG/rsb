import { describe, it, expect } from "vitest";
import { linkStyle } from "./graphStyle";

describe("linkStyle", () => {
  it("then_asked is solid with an arrow", () => {
    const s = linkStyle("then_asked");
    expect(s.dash).toEqual([]);
    expect(s.arrow).toBeGreaterThan(0);
  });
  it("cross_domain is dashed", () => {
    expect(linkStyle("cross_domain").dash.length).toBeGreaterThan(0);
  });
  it("unknown kind falls back to default", () => {
    expect(linkStyle("whatever").color).toBe(linkStyle("__none__").color);
  });
});
