export const LINK = {
  cross_domain: { color: "#e8724a", width: 1.8, dash: [5, 5], arrow: 0 },
  then_asked: { color: "#6ea0ff", width: 1.6, dash: [] as number[], arrow: 4 },
  default: { color: "rgba(255,255,255,0.16)", width: 1, dash: [] as number[], arrow: 0 },
};

export function linkStyle(kind: string) {
  return LINK[kind as keyof typeof LINK] ?? LINK.default;
}
