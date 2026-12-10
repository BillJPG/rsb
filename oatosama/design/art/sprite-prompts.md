# Oatosama — sprite sheet prompts (art line "gen")

Method follows Game-Anything's `bridge` game (`games/bridge/design/art/cast-provenance.json`): one strict sheet per
cast on flat magenta, then chroma-key → snap to the native pixel grid → atlas (`sprites.png` + `sprites.json`).

## How to use
1. Paste **STYLE BLOCK + one SHEET block** into an image model as one prompt (ChatGPT/GPT-image, Gemini, etc.).
   Landscape 3:2, the largest size offered (1536×1024 or more).
2. Generate 3–4 times; keep the one where **row counts are exact**, sprites don't touch, and the background is pure magenta.
3. Save as PNG (not JPG — JPG ruins the magenta key) with the file name given in the sheet, and send it to Claude.
   Claude runs the cut/snap/atlas script and wires the sprites in by enemy id; the code-drawn sprites stay as fallback.
4. Record which generation you picked (tool, date). Claude writes it into `design/art/<sheet>-provenance.json`.

Do not reference any existing game, studio or artist in the prompt. The designs below are original.

---

## STYLE BLOCK (prepend to every sheet)

```
Create ONE production sprite sheet PNG for an original browser card-battle game. The background is entirely flat
solid pure magenta RGB 255,0,255 (#FF00FF) behind all sprites. Do not draw any setting, floor, ground tiles,
cast shadows on the background, grid lines, frames, cards, UI, text, letters, numbers, or logos. Leave at least
48 final image pixels of pure magenta between all sprites, horizontally and vertically. Full silhouettes in every
cell, wide margins, nothing cropped. Canvas exactly 1536x1024 (3:2 landscape) or larger in the same ratio.

Style: crisp 16-bit pixel art, a polished SNES-era RPG monster/character aesthetic. Native art-pixel layout of
384x256 displayed at exactly 4x, so every art pixel is a clean 4x4 block on one canvas-aligned grid. Hard aliased
edges; no anti-aliasing, blur, soft gradients or painterly texture — only pixel dithering for shading. One-art-pixel
outline in deep plum #1e1626 (never pure black). Light from the upper left, shadow sides lower right, each hue
in a 3-step ramp (shadow / base / light). Chunky, expressive, readable silhouettes; big readable faces and eyes;
charming-spooky, not gory. All figures in three-quarter view facing LEFT (toward the player), standing on an
implied ground line at the bottom of their cell (feet/base aligned per row).
```

---

## SHEET 1 — `ja-n3-cast.png` (Japanese course, N3, night-market spirits)

```
Palette (with lighter/darker ramps): lantern red #d8433a, amber #f2a93b, gold #ffd166, warm cream #f6e7c8,
night indigo #2e2a5a, deep night blue #1b1f3b, moss green #5e8c61, river teal #3aa6a0, sakura pink #e98fa6,
stone grey #6b6f80, plum outline #1e1626.
Setting flavour (do not draw it): a Japanese night market of friendly-mischievous yokai spirits.
Each spirit about 40 art pixels tall (about 160 output pixels).

Four rows with sprite counts EXACTLY 6 / 6 / 4 / 2, in this left-to-right order.
Row 1 (two poses each: IDLE then HURT-recoil):
 (1-2) KITSUNE MONEYCHANGER: slender orange fox spirit in a dark-indigo merchant haori, small round glasses,
       holding a wooden soroban abacus; HURT: abacus beads flying, ears flat.
 (3-4) KOMAINU SHRINE ELDER: stout stone-grey lion-dog guardian with curly moss-green mane, a tiny red bib,
       stern frown, one paw raised; HURT: stone chip cracking off, eyes squeezed.
 (5-6) AME-ONNA RAIN WOMAN: pale woman spirit in a teal kimono under a tattered paper umbrella, long wet black hair,
       raindrops dripping around her; HURT: umbrella turned inside out.
Row 2 (two poses each: IDLE then HURT-recoil):
 (1-2) GOSSIPING BAKENEKO: plump two-tailed calico cat standing upright, paw cupped to its mouth whispering,
       sly half-closed eyes; HURT: fur puffed, both tails bristled.
 (3-4) KAPPA HEAD CLERK: green kappa with a water dish on its head, wearing a clerk's sleeve-garters, clutching a
       thick ledger and a brush; HURT: water splashing from the dish.
 (5-6) CHOCHIN-OBAKE LANTERN GHOST: a red paper lantern with one big eye and a long lolling tongue, floating, warm
       glow inside; HURT: paper torn, flame flickering out.
Row 3 (two poses each: IDLE then HURT-recoil):
 (1-2) ZASHIKI-WARASHI: small child spirit with a bob haircut in a red kimono, holding a temari ball, cheeky grin;
       HURT: pouting, ball dropped.
 (3-4) TENGU: red-faced long-nosed mountain goblin with black crow wings, yamabushi cap, feather fan raised;
       HURT: wings flared, fan knocked aside.
Row 4 (the player hero, facing RIGHT instead of left, about 36 art pixels tall):
 (1) APPRENTICE SCRIBE IDLE: young apprentice in an indigo happi coat with an amber sash, holding a big calligraphy
     brush like a staff, a paper charm (ofuda) tucked in the belt, determined smile.
 (2) APPRENTICE SCRIBE CAST: same character, brush swung forward, a glowing gold ink stroke trailing from the tip.
```

## SHEET 2 — `ja-n2-bosses.png` (N2 spirits, both bosses, mascot)

```
Same palette as the N3 sheet, plus snow white #eef4f8 and ice blue #9cc9e6.
Three rows with sprite counts EXACTLY 4 / 2 / 4, in this left-to-right order.
Row 1 (about 40 art pixels tall, IDLE poses only):
 (1) BINBOGAMI GOD OF POVERTY: gaunt old spirit in patched grey robes, empty coin purse, a broken paper fan.
 (2) YUKI-ONNA SNOW WOMAN: elegant pale woman in a white kimono with ice-blue sash, breath of frost, snowflakes.
 (3) NUE CHIMERA: monkey face, tanuki body, tiger legs, a snake for a tail, wrapped in dark cloud wisps.
 (4) TANUKI GRAND MERCHANT: round-bellied tanuki in a gold-trimmed merchant coat, straw hat, sake gourd, big grin.
Row 2 (BOSSES, about 64 art pixels tall, IDLE poses only):
 (1) NURARIHYON MASTER OF THE NIGHT MARKET: elderly yokai lord with a long gourd-shaped bald head, refined dark
     plum haori with gold crests, sitting-standing with a long kiseru pipe, calm smug smile, lantern glow behind.
 (2) KYUBI NINE-TAILED FOX: majestic white-gold fox spirit with nine flowing tails fanned in an arc, blue foxfire
     wisps (kitsunebi), red shrine markings on the face.
Row 3 (mascot OATO-SENSEI, about 40 art pixels tall, four poses, facing the viewer):
 A friendly round oat bun (golden-brown baked bun with an oat-flake texture on top), small round black glasses,
 a tiny curled moustache, rosy cheeks, a white headband with a red dot; little stubby arms.
 (1) IDLE smiling. (2) TALKING with mouth open, one arm raised like explaining. (3) CHEERING both arms up,
     sparkles. (4) THINKING, hand on chin, one eyebrow raised.
```

## SHEET 3 — `ai-cast.png` (Foundations of AI, dungeon of ML failure modes)

```
Palette (with lighter/darker ramps): deep slate #1a2230, steel #4a5a70, pale steel #9aa8ba, neon cyan #3ee6e0,
neon magenta #e83fa0, lime #a6e64a, warning amber #f2a93b, cream white #e8eef2, outline #0e1218 (use it instead
of plum for this sheet).
Setting flavour (do not draw it): an underground server-dungeon where machine-learning failure modes live as monsters.
Each monster about 40 art pixels tall (about 160 output pixels), IDLE poses only.

Three rows with sprite counts EXACTLY 4 / 4 / 4, in this left-to-right order.
Row 1:
 (1) MAZE GOLEM: a hulking golem built from grey maze-wall blocks with glowing cyan corridors running through it.
 (2) ENDLESS CORRIDOR SERPENT: a long serpent whose body loops back into itself in an infinity knot, tail in mouth.
 (3) LOCAL MINIMUM PIT: a round pit/crater in a bowl-shaped valley of stone with two glowing eyes peering out and
     small rocks rolling back into it.
 (4) BASE-RATE PHANTOM: a translucent sheet-ghost covered in tiny percentage-like dots (no readable text), holding
     a tiny balance scale tipped wrongly.
Row 2:
 (1) UNDERFIT BLOB: a dull, flat, almost featureless grey-lime blob drawn as a simple straight-edged lump, bored eyes.
 (2) OVERFIT SLIME: a jiggly magenta slime with far too many thin tendrils wrapped tightly around little floating
     data-point orbs, every orb hugged.
 (3) DATA LEAKAGE MIMIC: a treasure-chest mimic with teeth, its lid ajar and glowing answer-tags leaking out of it.
 (4) IMBALANCE HYDRA: a hydra with one enormous head and several tiny weak heads on thin necks.
Row 3:
 (1) VANISHING GRADIENT WRAITH: a hooded wraith, solid and bright at the top, fading into dithered transparency
     toward the bottom until it disappears.
 (2) EXPLODING GRADIENT DRAKE: a small wyvern with jagged cracks of amber energy bursting from its body, sparks.
 (3) ONE-ARMED BANDIT KING: a crowned slot-machine creature with one lever arm, coin mouth, greedy grin, three reels
     showing only simple fruit shapes (no text).
 (4) OPEN-LOOP HALLUCINATOR: a floating robot head with an open antenna loop, spiral eyes, emitting colourful
     dream bubbles of nonsense shapes.
```

## SHEET 4 — `ai-boss-hero.png` (AI boss, AI hero)

```
Same palette as the AI sheet.
Two rows with sprite counts EXACTLY 1 / 2.
Row 1 (BOSS, about 64 art pixels tall): THE BLACK BOX — a towering monolithic black cube on spider-like cable legs,
 a single glowing cyan seam-eye, faint neon circuit lines under the surface, cables trailing behind.
Row 2 (player hero, facing RIGHT, about 36 art pixels tall):
 (1) DATA KNIGHT IDLE: a young engineer-knight in a hooded cyan-and-slate jacket with a small shoulder plate,
     a glowing keyboard-shard sword, a backpack with a blinking antenna.
 (2) DATA KNIGHT CAST: same, sword thrust forward, a cyan arc of light trailing.
```

---

## Optional: backdrops (no magenta — full scenes)

```
Crisp 16-bit pixel art background, native 320x180 shown at exactly 6x (1920x1080), hard pixel edges, dithered
gradients only, no text, no characters, no UI. Side-view battle stage with an empty flat ground strip along the
bottom quarter where characters will stand (left and right thirds clear).
(A) A Japanese night market street at night: rows of red and amber paper lanterns on strings, wooden stalls with
    noren curtains, a torii gate silhouette, a big pale moon, indigo dithered sky, warm glow. Save as bg-ja.png
(B) An underground server dungeon: stone arches, rows of server racks with blinking cyan/magenta LEDs, cables
    hanging like vines, faint fog, deep slate gloom. Save as bg-ai.png
```

## After generation (Claude's side)
`scripts/atlas.py`: key out #FF00FF (with a small tolerance) → find sprites row by row (connected components) →
downscale ×4 with nearest-neighbour after detecting the grid phase → quantize to the sheet palette → pack into
`public/art/<sheet>.png` + `<sheet>.json` (`{ "ja-n3-tengu-idle": {x,y,w,h}, ... }`) keyed by enemy id + pose →
`getEnemySprite()` returns the atlas frame when present, else the code-drawn sprite.
