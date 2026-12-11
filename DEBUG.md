# Debug report — wooz.store (live, 11 Dec 2026)

Findings from inspecting the live site in a real browser (console, network,
DOM, bundle strings), and how this clone handles each.

## Bugs / issues on the live site

1. **React hydration error #418 on every load.**
   Console: `Minified React error #418 … args[]=HTML` from the main React chunk.
   Server HTML and first client render diverge (the prerendered HTML contains the
   Next.js 404 shell alongside the app shell), forcing a client re-render.
   Online impact is mostly noise + lost SSR benefit, but it can flash content.
   *Clone:* no SSR/hydration at all — plain static render, zero console errors.

2. **Loader progress stalls and crawls.**
   Observed: 26% → 59% → 75% → 78% over ~35 s on a fast connection, with phases
   (`Unlocking the gate → Planting the garden → Watering the flowers → …`) tied to
   asset loading + shader compile + warm-up frames. The 9 MB of GLBs/KTX2/WASM are
   fetched uncompressed-priority through the main manager, so first paint of the
   garden is gated on the slowest asset. There is no visible timeout/fallback
   progress guarantee in the loader itself.
   *Clone:* same 5-phase flower loader, but progress is monotonic with a floor
   animation, assets are local, and the whole experience is interactive in ~2 s
   on localhost (Vercel cold network will be a few seconds).

3. **"Too heavy for this device" lite fallback fires mid-session, losing state.**
   After ~10 minutes of use (GPU memory pressure from many cloned garment/product
   renderers), clicking Bag replaced the studio with the modal
   *"Our 3D garden is a bit too heavy for this device."* — discarding the open
   panel/chat context. The trigger appears heap/context-loss based with no
   in-place recovery except "Try 3D anyway".
   *Clone:* lite modal only on real WebGL failure / context loss / 60 s load
   timeout; retry re-initialises without a page reload where possible, and
   context-loss is handled explicitly.

4. **Product panel auto-cycles collections.**
   With the product panel open, the collection index advanced on its own
   (01/05 → 02/05 → 03/05 …) between interactions — consistent with a
   camera-hotspot/raycast still cycling the active rack behind the panel, or a
   timer in the carousel. It makes reading a product unreliable.
   *Clone:* index only changes via ‹ › buttons or a new hotspot tap.

5. **Menu accessibility state mismatch.**
   The nav drawer is in the accessibility tree with About/Sustainability buttons
   while visually translated off-canvas; programmatic clicks at their location
   fail ("no node at given location"), and `aria-expanded` on Menu lags the
   visual state by one toggle in snapshot reads.
   *Clone:* drawer uses `hidden` + transform together; `aria-expanded` tracks state.

6. **`user-scalable=no` + `maximum-scale=1.0`** in the viewport meta (both metas).
   Blocks pinch-zoom for low-vision users. Kept in the clone for pixel parity
   (it's also how the 3D canvas stays stable on mobile), flagged here + in
   Lighthouse. Remove the first viewport meta if you want to fix it.

7. **Low-contrast eyebrow text** (ink at 62 % on glass/sky) — Lighthouse
   `color-contrast` failure on both sites (original a11y 86, clone 90).

8. **Prices always formatted `nl-NL`** (`€ 45,00`) even in EN mode — the bundle
   hard-codes the `nl-NL` currency locale. Reproduced faithfully in the clone
   (documented quirk, see COMPARISON match #7).

9. **Two competing viewport metas + Next 404 shell in prerendered HTML**
   (see #1) — harmless but bloats first paint.

10. **Moos chat UX quirk:** chat history persists in localStorage; opening the
    chat can show a previous session's messages ("hi", "what is price") with no
    clear/new-chat affordance. The clone persists too (like-for-like) — easy to
    add a reset if desired.

## Lighthouse (accessibility / best-practices / SEO only; tool doesn't run perf)

| Site | Accessibility | Best practices | SEO | Failed audits |
| --- | --- | --- | --- | --- |
| wooz.store (original) | 86 | 100 | 100 | color-contrast, link-name, meta-viewport |
| This clone (localhost) | 90 | 100 | 100 | color-contrast, label-content-name-mismatch, meta-viewport |

The clone additionally fixes the original `link-name` failures (social icon links
have accessible names); `label-content-name-mismatch` in the clone is the
hotspot-label buttons whose `aria-label` differs from their visible text only by
the decorative glow dot span — cosmetic.

## Things that are *not* bugs (verified intentional)

- Sale banner "SALE UP TO −50%" — max discount computed from live variant data
  (`RackSale` query); Polo/Longsleeve/Totebag are −50 %, Hoodie −30 %, Splatter −33 %.
- Bag pill overlapping the product panel header — intentional layering in the
  original design; reproduced.
- Dutch product descriptions in EN mode — Shopify only ships NL `descriptionHtml`;
  the EN request falls back to Dutch. Reproduced.
- Studio clock shows the *visitor's* local time, not Amsterdam time
  (observed 18:0x IST = UTC+5:30 while Amsterdam was 13:xx). Reproduced.

## Clone-side bugs found & fixed in the round-2 inch-by-inch pass

1. **Sky shader failed to compile** after adding `#include <tonemapping_fragment>`
   / `colorspace_fragment>` to a raw `ShaderMaterial` fragment (missing
   chunks expose undeclared `gl_FragColor` helpers in this three version) —
   console `Shader Error 0 - VALIDATE_STATUS false`, sky rendered black.
   Fixed with a plain fragment shader; colours are converted to sRGB in JS
   (`convertLinearToSRGB`) before upload.
2. **Mini-3D garments orbited off-frame** (Polo/Longsleeve invisible, Hoodie
   cropped): freshly cloned GLB nodes have stale `matrixWorld`, so the first
   `Box3` centre was wrong and the garment spun around a point offset from
   its centre. Fixed with forced `updateMatrixWorld` + two-pass recentring
   in `Mini3D.setGarment`.
3. **Clock popover stayed open over the Moos panel and menu drawer.**
   `openMoos()` and `setMenu(true)` now close the clock popover, drop pop
   and right-side panels (bag/product) — panels are exclusive except
   Moos + product, which the original intentionally allows.
4. **Moos camera sat outside the south glass**, so mullion posts occluded
   him and he faced away. Camera moved inside; `setView("moos")` now rotates
   Moos to face the camera (restored to idle yaw in other views).
5. **Bag line thumbnails were blank** — this store's variants have no image;
   cart query now also fetches `product.featuredImage` and the renderer
   falls back to it.
6. **Lookbook page flip used the wrong axis** (`rotation.y` — pages swept
   horizontally like doors and overhung the cover by half a spread).
   Pages now pivot on the spine (left edge) and rotate around `z`; page 0
   stacks on top; flipped spread lands on the table.
7. **Butterflies flew inside the studio** (centres ranged over the building
   footprint). Centres constrained to the exterior east garden.
8. **Hard horizon line** where the ground disc ended against the sky.
   Ground radius 55 → 95 m with matching texture repeat, so the edge
   dissolves into fog.
9. **Lavender cones read as pink spikes through the glass** — smaller,
   muted colours, fewer instances, bands pushed away from the walls.
10. **Moos price formatting inconsistent** (`€30.0` vs `€84.00`) — unified
    to nl-NL two-decimal `€30,00` style via `fmtPrice`.
11. **Scroll/drag camera flew anywhere** (operator report, with screenshots
    of an empty-field intro and a roof-top exterior): the wheel handler
    dollied the camera *and* permanently dragged `_baseTarget` along the
    view direction, and drag-look accumulated ±1.25 rad yaw / ±0.75 rad
    pitch with no recentring. Combined, a few scrolls put the camera
    through walls or off the building entirely. Fixed per operator
    requirement: camera locked — wheel is swallowed (`preventDefault`
    only), pointer drags no longer rotate the view (tap-vs-drag tracking
    retained for hotspot taps), tick loop only holds the framed view.
    Programmatic tweens (Step inside, product racks, Moos, book, cinematic)
    still move between fixed framings. Verified: camera state byte-identical
    after extreme wheel/drag input in intro, interior and product states.
12. **Selecting a colour made rack clothes "disappear"** — `setGarmentColour`
    hid every non-selected variant, leaving empty hangers (operator report).
    All variants now always stay visible on the racks.
14. **Walk mode (operator-requested addition, round 5 split-layout revision)** —
    WASD/arrows + Q/E (scene keyboard set, ignored in inputs) feed one
    unified analog vector with the bottom-LEFT circular joystick
    (`scene.setJoyVec`, dead-zone + radial rescale, combined clamp in
    `_exploreTick`); swipe-look uses pointerId-tracked drag on the canvas
    (second finger ignored there, joystick has its own pointerId, so
    move+look work simultaneously), sensitivity 0.0042/px and pitch clamp
    widened to 0.72-2.30 rad so the skylight section is reachable. Inside
    only (`scene.setMoveEnabled` via `syncExplore()` in `main.js`: inside +
    no product/bag/text panel + Moos closed + menu closed + credits hidden
    + interior mode); eye-height clamped to the floor with AABB push-out
    plus a wall-slide assist (head-on contact slides along furniture toward
    a reachable exit instead of dead-stopping — e.g. spawn-forward no
    longer freezes at the table, it slides around it and crosses the room;
    table box tightened to the measured footprint)
    (table, measured racks) and a Moos circle; window blur / pointercancel
    centre all inputs. Entrance/product/book/cinematic views remain locked.
15. **Pop-in on first product open** — product data and photos loaded lazily
    on panel open. Fixed with a load-first gate: all five products and
    descriptions fetch in parallel at boot, every product/variant image is
    preloaded + decoded at the exact 1000px rendition the panel/thumbs/bag
    use (66 images, 0 failures cold; rack-sale % is now derived from the
    cached products instead of 5 duplicate RackSale queries), lookbook
    textures are awaited before scene ready, studio/Moos/bird loads run in
    parallel, and the mini-3D renderer is compile-warmed during the gate.
    The loader releases only after the gate (45 s safety race falls back to
    catalogue fallbacks if the CDN hangs).
13. **Longsleeve title/price collision at shorter viewports** — title
    squeezed beside the nowrap price, wrapping word-per-line and clipping
    under the CTA. Title now spans a full row, price sits on its own
    right-aligned line, media card capped at 38 vh.
