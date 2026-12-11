# LessBusy — 3D Garden Flagship Store

The LessBusy 3D garden flagship webshop — a walkable glasshouse store with
products, bag + demo checkout, the Moos guide and the Another Universe hub,
rebuilt as a static site (no build step).

**Live:** https://lessbusy-garden.vercel.app/ · **Repo:** https://github.com/lokesh12dev/lessbusy-garden

## Run

```bash
npm start          # serves on http://localhost:4180  (python3 -m http.server 4180)
# or any static server:
python3 -m http.server 4180
```

Open `http://localhost:4180/`. The 3D models, fonts, sounds and lookbook images are
vendored locally under `assets/` + `basis/` (23 MB), so it also works offline except
for the Shopify catalogue (which falls back to bundled data) and the Three.js CDN.

> Three.js is loaded from jsDelivr via import map (`index.html`). For a fully offline
> deploy, vendor `three@0.170.0/build/three.module.js` + `examples/jsm/` and repoint
> the import map.

## Deploy (Vercel)

Production is a static deploy (`vercel.json`: no build step, output = repo root,
long-cache headers for `assets/` + `basis/`):

```bash
vercel --prod        # production deploy to https://lessbusy-garden.vercel.app
```

Every push to `main` can also auto-deploy if the GitHub repo is connected in
Vercel; the CLI deploy above is the source of truth.

## What it is

| Original (wooz.store) | This clone |
| --- | --- |
| Next.js (App Router, Vercel) + React Three Fiber + Three.js WebGPU paths | Vanilla ES modules + Three.js 0.170 (WebGL2) |
| `models/v2/studio.glb` (+ mobile variant), `moos.glb`, `bird.glb`, KTX2 basis textures | Same GLB/KTX2 files, vendored locally |
| Shopify Storefront GraphQL (`wooz-206.myshopify.com/api/2026-10`) | Same operations (`js/shopify.js`): `CreateCart`, `GetCart`, `AddToCart`, `UpdateCartLines`, `RemoveCartLines`, `GetProductByHandle`, `RackSale`, localized `descriptionHtml` |
| Loader (flower SVG, 5 phases), intro, studio hotspots, product panel (3D/Photos), bag, Moos chat, garden clock, sale banner, drop-board countdown + calendar, lookbook, coffee film/cinematic, English only | All reimplemented — see `COMPARISON.md` for the 10 verified matches |
| `POST /api/moos` (Vercel AI SDK → Anthropic Haiku) | Local Moos guide (`js/moos.js`): automatic greeting, persistent common-message chips + contextual follow-ups, “Answer” button answers any typed question (clothes/₹ prices/budgets/sizes/colours/gifts/walk/buy/time/maths/random message, never-dead-end fallback), tools setMood/openCollection/openBag/stepInside. Set `CONFIG.moosEndpoint` in `js/config.js` to point at a real endpoint — the client already speaks the AI-SDK stream protocol |
| GA4 `G-TDKEGF7JZ2` | Disabled by default (`CONFIG.analyticsId = ""`) so clone traffic never hits the original property. Paste your own ID to enable |

## Structure

```
index.html          markup for all overlays/panels
css/app.css         design system (tokens recovered from original --wz-* variables)
css/fonts.css       @font-face (Fraunces, Instrument Sans, Lobster, libre)
js/config.js        Shopify domain/token (public storefront token), drop date, maps
js/i18n.js          complete EN + NL string tables (recovered from the original bundle)
js/shopify.js       Storefront GraphQL client + cart (localStorage `shopify_cart`)
js/scene.js         Three.js garden/studio, garments, Moos, birds, signs, board, book, cinematic, day-night
js/mini3d.js        product-panel 3D preview (cloned garment meshes, drag to spin)
js/moos.js          local Moos brain (quick messages, clothes/₹ catalogue, sizes, gifts, controls, random, fallbacks)
js/main.js          loader, intro, chrome, panels, bag, clock, calendar, wiring
assets/             models, sounds (ambient/birds/swoosh/pageflip), lookbook pages, fonts, avatar
basis/              KTX2 basis transcoder (js + wasm)
DEBUG.md            bugs found on the live site + how the clone handles them
COMPARISON.md       original-vs-clone verification notes (10 matches + known deviations)
```

## Notes

- **Cart works against the real shop.** Adding a product creates a real Shopify cart
  on the store's product API; Checkout is a fully local demo checkout (no payment, never leaves the site). Test orders are not
  placed unless you complete checkout — don't.
- **Drop date:** Sunday 25 Oct 2026, 15:00 Europe/Amsterdam (from the original bundle).
  Before that moment the intro shows the closed state + countdown board; after it,
  "NOW OPEN". Edit `CONFIG.dropDateLocal` to re-target.
- Debug hooks: `window.__wooz` (scene, openProduct, setLang, shopify, buildICS…)
  and `window.__scene` are exposed for inspection/testing.
