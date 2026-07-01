// Design tokens ported from RSB Chat.dc.html (terminal palette · airy density · glass surface).
export const T = {
  appBg:
    "radial-gradient(1200px 620px at 50% -12%, rgba(78,92,150,0.32), transparent 60%), #06070b",
  winBg: "rgba(19,21,29,0.72)",
  sideBg: "rgba(13,15,21,0.58)",
  cardBg: "rgba(28,30,41,0.55)",
  border: "rgba(255,255,255,0.16)",
  hair: "rgba(255,255,255,0.07)",
  text: "#ededef",
  muted: "rgba(237,237,239,0.5)",
  faint: "rgba(237,237,239,0.4)",
  grounded: "#5bd6a0",
  mono: "'JetBrains Mono', monospace",
  sans: "'Hanken Grotesk', system-ui, sans-serif",
};

export interface Persona {
  id: "john" | "joe";
  name: string;
  role: string;
  desc: string;
  accent: string;
  accentSoft: string;
  lane: string;
}

export const PERSONAS: Record<"john" | "joe", Persona> = {
  john: {
    id: "john",
    name: "John Stonk",
    role: "The Oracle",
    desc: "He sees connections before you see the problem.",
    accent: "#5b9bd5",
    accentSoft: "rgba(91,155,213,0.16)",
    lane: "Lane A · map",
  },
  joe: {
    id: "joe",
    name: "Joe Sharp",
    role: "The Sparring Partner",
    desc: "He won't think for you. He'll make your thinking harder to kill.",
    accent: "#e8724a",
    accentSoft: "rgba(232,114,74,0.18)",
    lane: "Lane B · design",
  },
};

const KNOWN: Record<string, string> = {
  finance: "#5b9bd5",
  economics: "#5b9bd5",
  "economics, econometrics and finance": "#5b9bd5",
  ecology: "#5bd6a0",
  "agricultural and biological sciences": "#5bd6a0",
  "environmental science": "#5bd6a0",
  biology: "#5bd6a0",
  web: "rgba(255,255,255,0.28)",
  query: "#c9a6ff",
};

const FALLBACK = ["#e8724a", "#8fbce6", "#e9c46a", "#b892ff", "#7fe0c0", "#ef476f"];

export function domainColor(domain?: string): string {
  const d = (domain || "").toLowerCase();
  if (KNOWN[d]) return KNOWN[d];
  let h = 0;
  for (const ch of d) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}
