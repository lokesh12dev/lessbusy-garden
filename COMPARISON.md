# Original vs clone — comparison notes

Method: drove both sites in a real browser (screenshots above in the session),
captured network traffic, console, DOM text and bundle strings from wooz.store,
then ran the clone through the same flows. 10 matches below (requirement: 10).

## 10 matches ✅

1. **Loader** — sky/clouds, "WOOZ STUDIO", growing-flower SVG (stem → leaves →
   bud → coloured petals, grass, water drop), phase captions in order
   *Unlocking the gate → Planting the garden → Watering the flowers →
   Polishing the glass → Letting it bloom* + % counter, "Best with sound on",
   "Rather shop right away? Go to the 2D shop". NL phases also exact.

2. **Intro** — "Welcome to / **Wooz** *Studio*" Fraunces title, copy
   *"A little glasshouse at the end of a wild garden…"*, dark **Step inside**
   pill, underlined *Step inside without sound* (Shop in 2D pill removed in the LessBusy rebrand),
   sale banner on top, (i) button bottom-left. Closed-state variant with
   countdown + Remind/Add-to-calendar exists for before the drop.

3. **Studio chrome** — left glass pill: Menu | sound-wave toggle | green
   centre **Bag** pill with count; right clock pill (sun icon,
   HH:MM, green dot); bottom-left **Ask Moos / Your studio guide** dark pill
   with avatar; red #d9412f marquee banner "SALE UP TO −50% • …" (ARIA
   "Sale: up to 50% off"). Same glass blur/saturate, tokens `#1b3327/#2e9e52/#faf9f6`.

4. **3D studio & hotspots** — same `studio.glb` glasshouse (logo wall, racks,
   table, chair, lamp), same garment meshes per rack with colour variants
   (Splatter 3, Hoodies 4, Polos 6, Longsleeves 5 — all colour variants hang
   on the racks by default), projected HTML labels — only **one label at a
   time**, cycling between racks —
   *"Splatter · 3 colours"* etc., "Tap anything that glows" hint, glowing
   markers, rack signs (Splatter/Hoodies/Polos/Longsleeves + −50% tags),
   Moos character in sage hoodie (idle/wave/happy/think/walk clips),
   birds in the sky, Sale arrow sign, drop board, lookbook on the table,
   coffee cup. Camera locked to framed views (see round-3 note below).

5. **Product panel (01–05)** — ‹ › collection pager, bag + close icons,
   3D/Photos segmented toggle, *"Drag to play"* hint, auto-rotating garment
   (drag/arrows to spin), Photos mode with counter (Hoodie 1/17 — exact),
   thumbs, prev/next, click-zoom; eyebrow *"Splatter • MADE IN HOLLAND"*,
   Fraunces title, `−33% € 45,00 € 30,00`, COLOUR swatches with the original
   hexes, SIZE grid with sold-out strikes/disabled (verified live stock:
   Splatter Sky Blue S/XL sold out, Foam Green all sold out…), Details /
   Made with care accordions with the live Dutch descriptionHtml, sticky
   CTA ("Select a size → Add to bag → Added to your bag"), totebag
   pre-selected "Beige · One Size".

6. **Real Shopify commerce** — same Storefront API version/domain/token,
   same GraphQL operations; cart created on load (`localStorage shopify_cart`),
   Add to bag uses the storefront cart API, bag count/subtotal/qty +/−/remove
   all verified; Checkout is now a local demo checkout (LessBusy rebrand)
   (€30,00 Splatter Tee Sky Blue · M).

7. **Bag panel** — "Your bag / Je tas", empty state copy
   (*"Wander through the studio and tap a clothing rack…"*, **Explore the
   studio**), line items with variant image/options, quantity steppers,
   remove, Subtotal, *"Shipping & taxes calculated at checkout."*, prices in
   nl-NL format in both languages (original quirk reproduced).

8. **Menu / About / Sustainability** — left drawer with big Fraunces
   About/Sustainability, Terms of Service + 2D Website links, EN/NL pill
   switch (full NL string table, incl. "Tas", "Vraag Moos", "Stap binnen"),
   Instagram/Facebook icons; About = *Our Story* + LOVE sign-off,
   Sustainability = *What sustainability means to Wooz* + *Made in Holland*
   (texts verbatim from the original bundle).

9. **Garden clock** — visitor-local time ticking in the pill; tap opens
   *Garden time* popover (phase name: Night/Sunrise/Morning/Midday/Afternoon/
   Golden hour/Dusk, circular 24h dial 00/06/12/18 with sun knob, LIVE,
   *Play a day*, Now, *"Psst: hold the clock to fast-forward time."*);
   hold-to-fast-forward;
   time drives sun/sky/fog/lamps (18:xx = golden daylight, 22:00 = night
   interior lamps — both verified against the original's behaviour).

10. **Moos, film, lookbook, calendar, sounds, credits** —
    Moos chat panel (Wooz guide header, online/typing states, starters
    *What suits me? / Show me the hoodies / Who are you?*, mint/dark bubbles,
    price answers with live catalogue, collection-opening tool that waves +
    flies the camera + opens the product); coffee hotspot → cinematic tour +
    credits (*A garden full of clothes — Created by Lokesh & Riyaz — Tap anywhere to
    return*; LessBusy rebrand replaced the original contributors); lookbook flip-through
    (wz04…wz16 3D pages); drop board with flap countdown / NOW OPEN +
    calendar popover (early vs open-only alerts; .ics download with VALARMs;
    Google Calendar TEMPLATE URL; date string *"The greenhouse opens Sunday
    25 October at 15:00 (Amsterdam)."* — ICS DTSTART 20261025T140000Z ✓);
    ambient/birds/swoosh/pageflip sounds with mute toggle.

## Known deviations (honest list)

- **Moos brain is local**, not the live Anthropic endpoint (no server key in a
  static clone). Same UI/tools; answers are rule-based. Point
  `CONFIG.moosEndpoint` at your own `/api/moos` to restore the AI.
- **3D renderer:** original uses react-three-fiber with WebGPU/TSL shader
  effects (custom wind/cloud/grass/flower/critter shaders, baked lightmap
  blending sky↔aux by time of day, depth-of-field/bokeh). Clone uses plain
  Three.js WebGL2 on the same GLBs: baked diffuse + dynamic sun/hemisphere/
  lamps. Garden dressing (grass blades, flowers, hills, trees, clouds) is
  procedural approximation, not the original shader systems. Silhouette and
  layout match; close-up texture richness is lower.
- **Analytics off** by default (original sends GA4 `G-TDKEGF7JZ2`).
- **Loader speed:** local assets load in ~2 s vs tens of seconds on the live
  network — phases still play in order.
- **Totebag 3D preview** uses the product photo on a plane (no separate tote
  mesh exists in `studio.glb`; the tote is baked into the studio mesh).
- Fonts: same families/files locally (Fraunces variable, Instrument Sans,
  Lobster, libre); `font-display: swap` retained.

## Round-2 verification (same day, inch-by-inch pass)

Re-captured the original (loader, intro, interior, circular clock dial,
Moos chat + "Show me the hoodies" reply, Hoodie 02/05 panel at −30 %
€120,00 → €84,00 with sold-out sizes) and diffed the clone state by state,
then fixed every visible delta found. Verified live in the clone afterwards
(desktop viewport, zero console errors on a fresh load):

- **Loader** — 6-petal smile flower, grass line, phase captions + % reaching
  100%, fade into intro. (Original's ~78 % stall is its bug — not reproduced.)
- **Intro** — gradient sky dome (bright day sky, pale horizon), soft fogged
  hills, dirt path + stepping stones, picket fence + bench right, Sale arrow
  sign left at mid-distance, drop board, lollipop trees kept back from glass.
- **Interior** — all rack colour variants hanging, one cycling hotspot label,
  warm sun pools with mullion stripes on the floor, lamps at night only,
  Moos centre-left in sage hoodie, table book/tote/lamp/coffee as in GLB.
- **Clock dial** — circular 24h gradient ring (00/06/12/18), sun knob at
  current hour, LIVE centre time, Play a day / Now, drag scrubs time-of-day.
- **Product panels 01–05** — mini-3D garment centred and spinning for every
  handle (Splatter/Polo/Longsleeve/Hoodie), tote uses photo plane (no tote
  mesh in GLB), prices/discounts/sold-out sizes from live Shopify data,
  rack garment isolated in the 3D view while panel is open, restored on close.
- **Moos** — opens to an inside-the-studio close-up, Moos turned to face the
  camera waving; chat stays open while it opens a collection
  (*"Show me the hoodies" → "Moos is opening the hoodies…" → hoodie panel*);
  prices in uniform nl-NL format.
- **Bag** — thumbnails on every line (variant image, falling back to product
  featured image), qty steppers, remove, subtotal, local demo checkout.
- **Menu / NL** — drawer closes bag/product/clock panels; EN→NL re-renders
  everything (`html lang=nl`, "Tas", "Vraag Moos", "Over ons").
- **Lookbook** — opens on the table book, pages flip around the spine
  (rotation.z), flipped spread lands on the table, next spread revealed.
- **Cinematic** — coffee hotspot path plays with chrome hidden, tap returns
  to the interior view.

## Round 3 — camera lock (operator requirement)

The operator found scroll/drag camera movement unacceptable ("going
everywhere") and asked for a completely fixed entrance/interior: scroll
never moves the camera; the only way in is **Step inside**, which tweens to
the fixed interior view. Implemented by removing the wheel dolly and
drag-look accumulation in `scene.js` (wheel now only `preventDefault`s;
pointer drags only distinguish tap-vs-drag for hotspots; the tick loop just
holds `lookAt(_baseTarget)`). Verified programmatically in intro, interior
and product states: camera position/quaternion/target byte-identical after
±2400 wheel deltas and a 520×320 drag on canvas and overlay. This is a
deliberate deviation from the original's free camera, per operator instruction.

**Walk mode (added after round 3, operator request; round 5 revision):**
inside the plain interior (no panels/chat/menu open) the room is walkable
with a split game layout — a large circular joystick bottom-LEFT
(`#joyBase`, roll with mouse/touch/pen; direction relative to view,
distance = analog speed, spring-back on release, reset button on the ring),
swipe-look on the room/right side (drag to turn/pitch, pitch now reaches
the skylight section at phi 0.72), and WASD/arrows + Q/E restored as a
unified input vector in `scene.js` (ignored while typing or panels open).
Multi-touch is pointerId-tracked so left-thumb move and right-thumb look
work simultaneously. Movement is bounded to the glasshouse floor with
push-out collision on table/racks/Moos; the joystick hides automatically
while any panel/chat/menu is open and the Moos cluster shifts above it.

**Load-first gate (round 4):** the loader does not release until everything
is in memory — studio GLB (every rack garment), Moos and the birds load in
parallel (bird GLB fetched once, parsed three times), all 12 lookbook page
textures are awaited, then all five products + descriptions are fetched and
every product image is preloaded and decoded at the exact rendition the UI
uses (1000px; thumbs and bag reuse the same cached file — no duplicate
downloads), plus the mini-3D preview renderer is shader-warmed. Loader
progress maps scene 0-82% then preload 82-98% so the flower fills smoothly
with no stall. Cold first-run measured here: 66 images, 0 failures; warm
re-loads complete the whole preload in ~1-8 s. A 45 s safety race proceeds
with fallbacks if the image CDN ever hangs.

Also fixed in round 3:
- **Rack clothes no longer disappear on click** — `setGarmentColour` now
  keeps every colour variant visible; selection only changes panel + mini.
- **Mini "Drag to play" verified** — synthetic 180 px drag rotates the
  garment +2.16 rad; auto-spin visible between frames 1.4 s apart.
- **Longsleeve title collision** — title now takes a full-width row, price
  on its own right-aligned line; media card trimmed (38 vh) so title +
  price + colour row fit above the CTA at shorter viewport heights.

Residual honest deltas after round 2: garden dressing is procedural
(simplified trees/fence/bench/bushes/lavender/hills vs the original's shader
garden — layout and silhouettes match, close-up richness lower); Moos
answers are rule-based (same UI/tools); butterflies are simple two-plane
flappers kept outside; loader finishes in seconds locally.
