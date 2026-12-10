// Oatosama pixel palette: one limited set (26 colours) shared by both courses.
// Night market (JA): lantern reds, ambers, indigo night. AI dungeon: teal/cyan circuitry, deep slate.
// Every sprite, backdrop and CSS token draws from this list. Keep additions rare and documented in src/art/README.md.
// The same values exist as CSS variables (--px-<name>) in src/styles.css; keep the two in step.

export const PAL = {
  // inks and night (outlines, panels, sky)
  ink0: '#0d0b14', // outline / darkest ink
  ink1: '#1a1626', // page background, deep night
  ink2: '#2a2340', // panel fill, indigo night
  ink3: '#3d3459', // frame mid, far rooftops
  ink4: '#5b5080', // frame light edge
  fog: '#9a90bd', // muted text, distant haze
  paper: '#ebe4f2', // body text, paper lantern
  bone: '#fff6df', // highlight, glints, moon
  plum: '#5e2f52', // dusk horizon
  // lantern reds
  red0: '#5c1a26',
  red1: '#b0303a',
  red2: '#e8573f',
  // ambers / lantern glow
  amb0: '#8a4a1c',
  amb1: '#f0a23a',
  amb2: '#ffd56b',
  // oat / skin / wood
  oat0: '#9c6a3e',
  oat1: '#d9a56b',
  oat2: '#f5d7a4',
  // teal / cyan circuitry
  tea0: '#0f3a44',
  tea1: '#1f7f7f',
  tea2: '#3ecbc0',
  tea3: '#a6f7e9',
  // deep slate (AI dungeon walls)
  sla0: '#141e29',
  sla1: '#273a4c',
  // xp green, spell violet
  grn1: '#4fb35a',
  vio1: '#8a5cd6',
} as const

export type PalKey = keyof typeof PAL

/** Ramps (dark → light) used for 3-tone shading. Light always comes from the top-left. */
export const RAMPS = {
  lantern: [PAL.red0, PAL.red1, PAL.red2, PAL.amb2],
  amber: [PAL.amb0, PAL.amb1, PAL.amb2, PAL.bone],
  oat: [PAL.oat0, PAL.oat1, PAL.oat2, PAL.bone],
  teal: [PAL.tea0, PAL.tea1, PAL.tea2, PAL.tea3],
  night: [PAL.ink1, PAL.ink2, PAL.ink3, PAL.ink4],
  slate: [PAL.sla0, PAL.sla1, PAL.ink3, PAL.fog],
  paper: [PAL.fog, PAL.paper, PAL.bone, PAL.bone],
} as const

/** Per-course accent tokens (UI chrome that follows the current course). */
export const COURSE_TOKENS = {
  ja: { accent: PAL.amb1, accentDark: PAL.red1, glow: PAL.amb2, frame: PAL.red0 },
  ai: { accent: PAL.tea2, accentDark: PAL.tea1, glow: PAL.tea3, frame: PAL.tea0 },
} as const
