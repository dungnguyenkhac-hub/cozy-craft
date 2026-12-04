# Cardboard Workshop DIY — playable vertical slice

Cozy cardboard-crafting game prototype (web playtest, portrait 9:20). TypeScript + Vite + Three.js,
SVG for the top-down 2D stages, real WebGL 3D for folding, assembly, decoration and reveal.
No backend, no external assets: textures and sounds are procedural, progress is in `localStorage`.

## Run

```
npm install
npm run dev        # http://localhost:5173  (mobile on LAN: vite prints a network URL)
npm run build      # tsc --noEmit + vite build -> dist/
npm test           # vitest: geometry, tracing, fold math, order validation, save/reward
npm run gen:orders # regenerate src/data/orders/*.json from tools/build-orders.mjs
```

Automated playthrough (drives every stage with synthetic pointer events through the real input
handlers, no stage skipping): open `http://localhost:5173/?bot` (all 3 orders, fresh save) or
`?bot=resume` (continue current save). Progress log is in `window.__botLog`.

## Reference video

The reference (youtube.com/watch?v=glQQZtbsdx8) was **not inspected** — the build environment had no
way to watch video. Nothing here is based on observations of it; the flow follows the written
implementation order only. Assumed flow: customer → unbox → booklet → nest → cut → process →
decorate → assemble → reveal → pack → deliver.

## Orders (all three playable)

| # | Order | Parts | Steps (data-driven) |
|---|-------|-------|---------------------|
| 1 | Pastel Gift Box (tutorial) | 2 cardboard nets | nest, cut, fold (8 flaps), glue 4 corners, paint pink, star sticker, put lid on |
| 2 | Cream Toy Car | 14 cardboard (6 body + 8 wheel discs) + 2 wooden axles | nest ×2 sheets, cut (discs batch-cut), punch axle holes (discs batch-punched), fold sloping front, build body, glue seams, stack 4 wheels, paint cream, red stripe paper skins ×2, fit axles + wheels, roll |
| 3 | Rescue Helicopter (hero) | 24 cardboard + 2 wooden axles (exact count from the brief: cabin 6, boom 4, fin, stabilizer, blades 4, hub discs 2, tail strips 2, skids 2, bent supports 2) | nest/cut sheet 1, cut 3 windows, build + glue cabin, paint red, checked band skins ×2, lifebuoy decals ×2, build tail, paint cream, nest/cut sheet 2, punch hub, bend supports, stack hub, attach blades, final assembly (10 items), spin rotors |

## Controls (mouse or touch)

- **Drag** pieces/items; **tap** buttons. Every gesture is a pointer drag — no "Next" buttons in gameplay stages.
- Customer: drag the parcel down onto the bench. Unbox: swipe along the tape, drag flaps left/right, drag items to their dashed spots.
- Booklet: swipe pages (or ‹ ›). Reopen any time with 📖 (does not reset the stage).
- Nesting: drag silhouettes from the tray onto the sheet; tap a piece then ⟳ to rotate 90°; ↶ undo; Reset; 💡 hint (also automatic after 20 s idle or 3 invalid drops); Auto ✨ arranges using the authored solution (no penalty). Red = overlapping or off the sheet. ✂ Cut unlocks when every piece is valid. Drop a piece back on the tray to remove it.
- Cutting: trace the glowing blue contour with the knife (generous ~24px tolerance, scaled with screen width). Release and resume any time; reversals are fine. Then swipe across pieces to lift them, then swipe sideways to clear the scraps.
- Punch: tap blue dots; trace dashed window outlines.
- Fold / bend: swipe along the blue arrow (auto-completes past 70%).
- Glue: drag the bottle along the dashed blue seam; the camera turns to the next seam.
- Assembly / stacking: drag a part from the tray onto its pulsing ghost; it auto-fits. Wrong spot → gentle return.
- Paint: pick a colour, brush over the tinted parts. Wrong colour → hint, just paint over.
- Paper skin: brush glue inside the dashed strip → drag the paper onto the outline → scrape across to remove bubbles.
- Stickers: drag from the tray onto the outline.
- 3D view: drag empty space to orbit, mouse wheel to zoom, ⟲ ⟳ buttons rotate.
- Reveal: swipe to spin rotors / drag to roll the car / tap to pop the lid → 📦 Pack it. Pack: drag the item into the box, swipe down twice for the flaps. Deliver: drag the parcel up to the customer.
- 🔊 mute, ⌂ home (progress is kept; Continue/Resume).

## Architecture

```
src/core/      types.ts (schema), schema.ts (validation), geom.ts (polygon ops), trace.ts (cut coverage),
               foldMath.ts (hinge math shared with the generator), save.ts (SaveManager), audio.ts (AudioFeedback)
src/three/     workbench.ts (scene/camera/orbit/tweens/picking/thumbnails), partObject.ts (procedural part meshes,
               paint canvases, skins, decals), orderRuntime.ts (per-order 3D state, deterministic re-apply), textures.ts
src/stages/    base.ts (module interface + pointer drag + test Bot), home, customer, unbox (+extract), booklet,
               nest, cut (+extract parts), punch, fold, glue, assemble (subassembly/stack/final), paint, skin (+decal),
               reveal (+pack, deliver, reward); stage3d.ts shared 3D plumbing (orbit, drag-preview → snap)
src/app.ts     state machine HOME → CUSTOMER → UNBOX/EXTRACT → BOOKLET → steps[] → REVEAL → PACK → DELIVER/REWARD
src/data/orders/*.json   generated, validated at load (broken content shows an error screen, never skipped)
tools/build-orders.mjs   authoring tool: contours, fold panels, 3D targets, guaranteed nest solution
tools/blender/generate_assets.py   headless Blender GLB generator
```

Mapping to the requested runtime modules: OrderManager = `App` + `OrderRuntime`; StepRunner = `App.run/advance`;
InputRouter = `Stage.drag` / `Stage3D.route`; Nesting/Cut/Punch/Fold/Glue/Assembly/Paint/Skin/Delivery
controllers = the matching `stages/*.ts`; AssetRegistry = `PartObject` factory in `OrderRuntime.part()`;
SaveManager; AudioFeedback. Every stage has `enter()`, gesture handlers, `finish()` (real completion only)
and `exit()` (removes listeners/timers/frame callbacks).

Key rules implemented:
- Nesting uses true polygon intersection (proper edge crossings + strict interior containment + configurable
  gap), all in sheet-local units; rotation changes the polygon used for checks; shapes cannot be resized.
- Cutting follows the player's placed contours (board layout drives cut order) and measures arc-length
  coverage with contiguity (no fill by jumping, taps never complete); completes at 90% with small-gap auto-finish.
- 3D assembly targets are authoritative transforms authored separately from the nest layout; the preview
  tweens into the exact target and the real object replaces it in the same frame (no double render).
- Saves at every step (and nest placements live). Resume rebuilds holes, folds, placed parts, paint, skins and
  decals deterministically; the interrupted gesture restarts. Reward is paid once per order; replay allowed.

## Content authoring guide

1. Add an order builder in `tools/build-orders.mjs` (copy `toyCar()`):
   - `part(id, shapeId, label, contourMM, group, target, extra)` — contour CCW, Y-up, mm, not closed.
     `extra.holes = [{id, kind:'punch'|'window', contour}]`, `extra.fold = {mode, panels}` (one root panel;
     children with `hinge {a,b}` + `angleDeg`, they always fold toward part-local +Z), `anchor: true` to pre-place.
   - Place parts with `place(originMM, uAxis, vAxis)` (local X → u, local Y → v, thickness along u×v) or
     `T(posMM, quat)`. Groups get a transform; `inline: true` groups are attached to the product from the start.
   - `stick(id, label, lengthMM, radiusMM, group, target)` for wooden dowels (along local +Z).
   - `shelfPack(parts, sheet)` writes and verifies the guaranteed nest solution (throws if it doesn't fit).
   - `steps`: nest / cut / punch / fold / glue (paths in the view container frame, metres) /
     assemble (`containers`, `anchors`, `items` with `deps`, `style:'stack'` for disc stacks) / paint / skin / decal.
2. `npm run gen:orders`, then `npm test` — validation reports duplicate ids, missing groups/parts, invalid
   polygons, holes outside contours, unsolved/overlapping nests, impossible dependencies, parts never
   assembled, zones never painted, skins never applied.
3. The game picks up every `src/data/orders/*.json` automatically (sorted by `index`).

## Blender asset generator

Not required at runtime (the game builds identical procedural meshes from the same JSON). For GLB/FBX export:

```
blender -b --python tools/blender/generate_assets.py -- --input src/data/orders/helicopter_rescue_03.json --output public/assets/helicopter.glb
blender -b --python tools/blender/generate_assets.py -- --input src/data/orders/toy_car_02.json --output public/assets/toy_car.glb --fbx
blender -b --python tools/blender/generate_assets.py -- --input src/data/orders/gift_box_01.json --output public/assets/gift_box.glb --state flat
```

It extrudes contours with holes (bmesh triangle fill), builds hinge pivots per fold panel (folded in `final`
state), dowels, coloured skin/decal planes, procedural kraft/corrugated/wood materials, planar UVs that match
the runtime paint masks, named nodes `product_* / group_* / part_* / pivot_* / mesh_*`, converts Y-up→Z-up once,
and writes `<name>.manifest.json`. **Blender was not installed in the build environment, so this script has
not been executed** (see TEST_REPORT.md).
