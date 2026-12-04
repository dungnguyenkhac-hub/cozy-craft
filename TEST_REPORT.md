# TEST REPORT — Cardboard Workshop DIY slice

Date: 2026-12-03 · Environment: Windows 10, Node 26.14, Vite 8, Three r187, Claude desktop in-app browser (Chromium).
Legend: **PASS** = executed and passed · **PARTIAL** = executed, with limits noted · **NOT RUN** = not executed.

## Automated

| Test | Result | Notes |
|------|--------|-------|
| `npm run build` (tsc --noEmit + vite build) | PASS | Bundle 728 kB (188 kB gzip); single chunk warning suppressed. |
| `npm test` (vitest, 20 tests) | PASS | Polygon overlap (touching allowed, concave L vs bbox, identical, containment, gap), rotation changes checked polygon, self-intersection detection, trace coverage (tap can't complete, jumps don't fill gaps, reversal + resume completes), fold math (box walls upright, car slope meets roof line), all 3 orders validate, authored nests valid & unique, part counts (heli 24+2, car 14+2), broken order rejected with actionable messages, no resize via pose, reward once, checkpoint survives reload, corrupt save fallback. |
| Order validation on load | PASS | All 3 JSON files validate at startup; a broken file shows an error screen listing problems. |
| Full playthrough `?bot` (fresh save, 450×1000) | PASS | All 3 orders completed through every stage with synthetic pointer events dispatched to the real handlers (drag from tray, traced contours, taps, swipes, drops). 293 s total, **0 console errors**, coins 60+100+180 = 340, each order marked complete once. |
| Wrong/far assembly drop | PASS | Bot drops the first part far away at every assembly step and asserts nothing was attached. |
| Wrong punch tap | PASS | Bot taps an empty corner first at each punch step; nothing opens. |
| Nest validity gate | PASS | Bot asserts the Cut button only works after every piece is valid; manual check: overlapping pieces turn red, Cut stays disabled. |

## Manual / visual (in-app browser)

| Check | Result | Notes |
|-------|--------|-------|
| Finished products recognisable (rendered previews) | PASS | Gift box (pink, kraft lid, gold star), car (cream body, red striped paper, 4 two-disc wheels on axles), helicopter (red cabin with windows, checked band, lifebuoy badge, cream tail + fin + stabilizer, 4-blade rotor on hub, tail rotor, skids on bent supports). |
| Nesting: overlap + out-of-bounds highlighting, selection, tray counts | PASS | Screenshot-checked on the helicopter sheet. |
| Cutting: highlighted contour, dashed → solid progress, blade cursor | PASS | |
| Assembly ghosts + snap | PASS | Ghost opacity was too faint; now pulses 0.16–0.48. |
| Paint: only zone parts take paint; wrong-colour hint | PASS | |
| Pack: item dropped in box, flaps close | PASS | |
| Viewport 390×844: horizontal overflow / min touch target | PASS | No document or tool-row overflow; smallest visible button 44 px. |
| Viewport 450×1000 | PASS | Tool row 434/434 px wide (fits). |
| Refresh mid-order → Continue resumes at same step with nest placements preserved | PASS | Car reloaded during wheel cutting; resumed at `s04_cut` with S2 layout intact. |
| Replay after completion pays no coins | PASS | Unit test + reward screen text. |
| Real touch device | NOT RUN | No physical phone available. Touch was emulated with `pointerType:'touch'` synthetic events; real multi-touch / iOS Safari untested. |
| Audio output | PARTIAL | WebAudio code paths ran without errors; actual sound not listened to. Mute toggle persists. |
| Reference video comparison | NOT RUN | Video could not be inspected. |

## Blender

| Test | Result | Notes |
|------|--------|-------|
| `tools/blender/generate_assets.py` export | **NOT RUN** | Blender and Python are not installed on this machine. The script has never been executed — expect possible API fixes (bmesh triangle fill with holes, plane parenting) on first run. The game does not depend on it. |

## Known issues / limits

- P1 omitted: stencil, spray, colour mixing, roll-into-tube; two-finger rotate in nesting (button rotate only).
- Bend uses an 8-segment hinge chain (faceted, not smooth).
- The tray drag on touch devices may compete with horizontal tray scrolling when the tray overflows (only happens on the 12-piece helicopter sheet).
- Painting coverage counts both faces of a panel through one shared canvas (painting outside also paints inside).
- Paper-skin glue outline is drawn into the part texture; it is hidden under the paper afterwards, but stays visible on resume if you quit mid-skin.
- The reveal camera auto-rotates; the spin/roll gesture is a transform animation only (no physics, as specified).
- Only one bundle chunk (Three.js not split).
