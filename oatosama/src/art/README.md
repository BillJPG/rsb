# src/art: the Oatosama pixel art system

Everything visual that is "pixel art" comes from here: one palette, one sprite format, one renderer,
a sprite registry, painted backdrops and the card frame. Pages and game code should not hand-roll
colours or images; use these pieces and the `--px-*` CSS tokens/primitives in `src/styles.css`.

Originality rule: our characters are our own (yokai-style spirits for Japanese, ML-failure monsters for
AI, the oat-bun mascot Oato-sensei). Reference images inform only genre traits (chunky frames, limited
palette, stat bars, portrait windows, pixel fonts). Never trace or copy a character, layout, logo or lettering.

## API

```ts
import {
  PixelSprite, PixelBackdrop, PixelCard,             // components
  getEnemySprite, getPlayerSprite, getCardIcon,      // registry
  mascotSprite, heartIcon, heartEmptyIcon, skullIcon, orbIcon, swordIcon, shieldIcon, starIcon, linkIcon,
  PAL, RAMPS, COURSE_TOKENS, STD,                    // palette / standard sprite chars
  validateSprite, spriteToDataUrl, paintSprite, Grid, toSprite, useReducedMotion,
} from '../art'
```

| Piece | Use |
| --- | --- |
| `<PixelSprite sprite scale={3} flip? title? className? animate? frameMs? />` | Crisp `<img>` of a sprite. `scale` is an integer (CSS px per pixel). `title` gives it an accessible name; without it the image is decorative. 2-frame sprites animate every 500 ms unless `prefers-reduced-motion`. |
| `spriteToDataUrl(sprite, frame?, flip?)` | PNG data URL at 1:1, cached per sprite/frame/flip. Returns `''` without a DOM canvas. Validates rows in dev. |
| `<PixelBackdrop course variant='battle' \| 'portrait' \| 'menu' scale? seed? animate? />` | Low-res painted scene. `battle`/`menu` are 320x180 and, with no `scale`, fill their **positioned** parent at the smallest integer scale that covers it (cropped, bottom-anchored). `portrait` is 48x40 at x3 (144x120) for card windows. Deterministic per `seed`. Idle animation ~8 fps (lantern flicker, LED blink, data pulses), still under reduced motion. |
| `<PixelCard cost title subtitle? kind power course sprite? state? seed? className? style?>{children}</PixelCard>` | Presentational card face: frame, cost badge (top-left), kind strip + kind icon (top-right), portrait window (backdrop + sprite or big kind icon), name banner, power and cost bars. `state`: `normal` \| `selected` \| `disabled` \| `lit`. It is a `div`: wrap it in your own `<button>` for interaction and put the full aria-label on the button. |
| `getEnemySprite(enemyId, course)` | Authored sprite from `sprites/ja.ts` / `sprites/ai.ts`, else the course fallback (paper-lantern spirit / NaN slime). |
| `getPlayerSprite(course)`, `mascotSprite`, `getCardIcon(kind)` | Shared sprites in `sprites/common.ts`. |

**Sealed-spell rule.** In the game a card face must not reveal the card's name/answer. Pass the masked
gloss (`maskAnswer(card, card.meaning)`) as `title`, never `card.name`. Tags stay hidden until lit.

## CSS primitives (src/styles.css)

`.px-panel` (+ `--dark`, `--ja`, `--ai`, `--paper`), `.px-btn` (+ `--ghost`, `--teal`, `--red`, `--sm`, `--lg`;
press-down on `:active`, visible `:focus-visible`), `.px-bar` (`style="--value: 60%"`, variants `--hp`,
`--energy`, `--xp`, `--sp`, `--violet`, `--lg`; segment width `--px-seg`), `.px-badge` (+ `--teal`, `--red`,
`--dark`, `--num`), `.px-banner` (+ `--teal`, `--amber`, `--title`), `.px-heart` (+ `--empty`, `--lg`),
`.px-title`, `.px-num`, `.px-inset`. Put `.course-ja` / `.course-ai` on a wrapper to switch `--px-accent*`.

Fonts: `--px-font` = DotGothic16 (body, Japanese), `--px-font-num` = "Press Start 2P" (numbers, Latin
titles; use at 12/16/24/32 px). Keep running text at 14-16 px or more.

## Palette (26 colours, `PAL` in palette.ts = `--px-<name>` in CSS)

| Group | Keys |
| --- | --- |
| Ink / night | `ink0 #0d0b14` (outline), `ink1 #1a1626`, `ink2 #2a2340`, `ink3 #3d3459`, `ink4 #5b5080`, `fog #9a90bd`, `paper #ebe4f2`, `bone #fff6df`, `plum #5e2f52` |
| Lantern red | `red0 #5c1a26`, `red1 #b0303a`, `red2 #e8573f` |
| Amber glow | `amb0 #8a4a1c`, `amb1 #f0a23a`, `amb2 #ffd56b` |
| Oat / wood / skin | `oat0 #9c6a3e`, `oat1 #d9a56b`, `oat2 #f5d7a4` |
| Teal circuitry | `tea0 #0f3a44`, `tea1 #1f7f7f`, `tea2 #3ecbc0`, `tea3 #a6f7e9` |
| Slate | `sla0 #141e29`, `sla1 #273a4c` |
| Accents | `grn1 #4fb35a` (xp), `vio1 #8a5cd6` (spell) |

Standard sprite chars (`STD` in chars.ts):
`k` ink0 (outline) · `n i j l` ink1-4 · `f` fog · `p` paper · `w` bone · `u` plum · `r R e` reds ·
`a A y` ambers · `o O c` oats · `t T q Q` teals · `s S` slates · `g` green · `v` violet · `.` transparent.

## Sprite authoring rules

- Format: `{ w, h, palette, rows, frames? }`. One char per pixel, `.` transparent. Every row exactly `w`
  chars, exactly `h` rows, every char in `palette`. `validateSprite` enforces this (and the tests run it
  over the registry). `frames` = full row sets for a 2-frame idle; `frames[0]` should equal `rows`.
- Sizes: enemies **32x32**, bosses **48x48**, players **24x24**, mascot 32x32, card icons **9x9**,
  heart 9x8. Leave 1px empty margin for the outline.
- Use `palette: STD` and its chars. Need a colour outside the palette? Don't: pick the nearest ramp.
- 1px dark outline (`k`) around the silhouette. Light comes from the **top-left**: 3-4 tone ramps
  (dark, mid, light, highlight); highlight sparingly (1-3 pixels).
- Readable silhouette first: it should read as a flat black shape at x1. One focal feature (eye, visor,
  tongue) in a contrasting ramp.
- Idle frame 2: shift 1px (bob/squash) and change one small feature (blink, LED, flame). No more.
- Procedural option: `new Grid(w, h)` + `.ball(cx, cy, rx, ry, ramp)` (shaded ellipse), `.rect`,
  `.hline`, `.vline`, `.dots`, `.stamp(rows)`, `.outline('k')`, then `toSprite(STD, frame0, frame1)`.
  Ramps in chars: `RAMP_CHARS.oat`, `.lantern`, `.amber`, `.teal`, `.night`, `.slate`, `.paper`, `.violet`.
- Register enemies in `sprites/ja.ts` (`jaSprites`) / `sprites/ai.ts` (`aiSprites`) keyed by `Enemy.id`.

### Complete example (hand-written 9x8 heart, as in sprites/common.ts)

```ts
import { STD } from '../chars'
import type { Sprite } from '../pixel'

export const heartIcon: Sprite = {
  w: 9, h: 8, palette: STD,
  rows: [
    '.kk...kk.',
    'kwek.keRk',
    'keeekeeRk',
    'keeeeeRRk',
    '.keeeRRk.',
    '..keRRk..',
    '...kRk...',
    '....k....',
  ],
}
// <PixelSprite sprite={heartIcon} scale={3} title="1 HP" />
```

## Files

`palette.ts` tokens · `chars.ts` standard chars + ramps · `pixel.ts` format, validation, rasteriser ·
`build.ts` Grid builder + Bayer dither · `PixelSprite.tsx` · `scenes.ts` pure scene painters ·
`Backdrop.tsx` · `PixelCard.tsx` · `art.css` component styles · `useReducedMotion.ts` ·
`sprites/` registry (`index.ts`, `common.ts`, `ja.ts`, `ai.ts`) · `__tests__/pixel.test.ts`.
