import { CONFIG } from "./config.js";
import { createI18n, discountPct, phaseForHour } from "./i18n.js";
import { ShopifyClient } from "./shopify.js";
import { WoozScene } from "./scene.js";
import { Mini3D } from "./mini3d.js";
import { LocalMoos, detectCollection, MOOS_COLLECTIONS, MOOS_QUICK_MESSAGES, AUTO_GREETING } from "./moos.js?v=74";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---------- Language ----------
const i18n = createI18n(); // English only
const t = (k, v) => i18n.t(k, v);

function applyI18n() {
  document.documentElement.lang = i18n.lang;
  $$("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $$("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
  $$("[data-i18n-ph]").forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $("#loaderSound").textContent = t("loader.sound");
  updateClockAria();
}

// ---------- Drop date (Europe/Amsterdam) ----------
function zonedToUtc(year, month, day, hour, minute, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const dtf = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcGuess)).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
  const asLocal = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0);
  return new Date(utcGuess + (utcGuess - asLocal));
}
const DROP_UTC = (() => { const [d, time] = CONFIG.dropDateLocal.split("T"); const [y, m, dd] = d.split("-").map(Number); const [hh, mm] = time.split(":").map(Number); return zonedToUtc(y, m, dd, hh, mm, CONFIG.dropTimeZone); })();
const dropIsOpen = () => Date.now() >= DROP_UTC.getTime();
function formatDropDate() {
  const s = new Intl.DateTimeFormat(i18n.lang === "nl" ? "nl-NL" : "en-GB", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: CONFIG.dropTimeZone, hourCycle: "h23",
  }).format(DROP_UTC);
  return `${s} (${CONFIG.dropTimeZone.split("/")[1]})`;
}

// ---------- Shopify + state ----------
const shopify = new ShopifyClient();
const state = {
  cart: null,
  catalogue: {}, // handle -> {title, price, was, colours:[], handle}
  rackSale: new Map(),
  product: null, productHandle: null, productIndex: 0,
  selColour: null, selSize: null, view: "3d", photoIndex: 0,
  inside: false, hintSeen: false,
  moos: null, moosMsgs: [],
};

const FALLBACK = {
  splatter: { title: "LessBusy Splatter Tee", price: "30.00", was: "45.00", currencyCode: "EUR", colours: ["Sky Blue", "Foam Green", "White"], sizes: ["S", "M", "L", "XL"] },
  hoodie: { title: "Smiling Hoodie", price: "84.00", was: "120.00", currencyCode: "EUR", colours: ["Black", "Light Grey", "Sage Green", "Dark grey/Taupe"], sizes: ["S", "M", "L", "XL"] },
  polo: { title: "Everyday Polo", price: "40.00", was: "80.00", currencyCode: "EUR", colours: ["Black", "White", "Navy", "Green", "Light Grey Melange", "Ice Blue"], sizes: ["S", "M", "L", "XL"] },
  longsleeve: { title: "Have A Great Day", price: "35.00", was: "70.00", currencyCode: "EUR", colours: ["Black", "Brown", "Blue", "White", "Green"], sizes: ["S", "M", "L", "XL"] },
  totebag: { title: "LessBusy Smile Tote Bag", price: "5.00", was: "10.00", currencyCode: "EUR", colours: ["Beige"], sizes: ["One Size"] },
};

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), 2600);
  $("#srStatus").textContent = msg;
}

// ---------- Sound ----------
const sounds = {
  ambient: new Audio("assets/sounds/ambient.webm"),
  birds: new Audio("assets/sounds/birds.webm"),
  swoosh: new Audio("assets/sounds/swoosh.webm"),
  pageflip: new Audio("assets/sounds/pageflip.webm"),
};
sounds.ambient.loop = true; sounds.ambient.volume = 0.5;
sounds.birds.loop = true; sounds.birds.volume = 0.35;
sounds.swoosh.volume = 0.5; sounds.pageflip.volume = 0.6;
let soundOn = false;
function setSound(on) {
  soundOn = on;
  const btn = $("#soundBtn");
  btn.setAttribute("aria-pressed", String(!on));
  const waveOn = btn.querySelector(".wave-on"), waveOff = btn.querySelector(".wave-off");
  if (waveOn && waveOff) { waveOn.style.display = on ? "" : "none"; waveOff.style.display = on ? "none" : ""; btn.style.opacity = on ? "1" : "0.85"; }
  btn.setAttribute("aria-label", t(on ? "chrome.soundOff" : "chrome.soundOn"));
  if (on) { sounds.ambient.play().catch(() => {}); sounds.birds.play().catch(() => {}); }
  else { sounds.ambient.pause(); sounds.birds.pause(); }
}
function playSound(name) { if (soundOn) { const a = sounds[name]; if (a) { a.currentTime = 0; a.play().catch(() => {}); } } }
let _stepCtx = null;
function playStep() {
  if (!soundOn) return;
  try {
    _stepCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = _stepCtx, t = ctx.currentTime, dur = 0.07;
    const buf = ctx.createBuffer(1, Math.max(1, (ctx.sampleRate * dur) | 0), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const filt = ctx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, t); gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filt); filt.connect(gain); gain.connect(ctx.destination); src.start(t);
  } catch {}
}

// ---------- Sale banner ----------
function renderBanner() {
  const pct = state.rackSale.size ? Math.max(...state.rackSale.values()) : 50;
  const seg = `<span>${t("sale.upTo", { pct: pct }).replace("up to", "SALE UP TO").replace("tot", "SALE UP TO")}<i>•</i></span>`;
  $("#saleTrack").innerHTML = seg.repeat(12);
  $("#saleBanner").setAttribute("aria-label", t("sale.aria", { pct }));
}

// ---------- Panels helpers ----------
function showPanel(sel) {
  const p = $(sel);
  p.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => p.classList.add("open")));
  return p;
}
function hidePanel(sel, immediate = false) {
  const p = $(sel); if (!p || p.hidden) return;
  p.classList.remove("open");
  if (immediate) p.hidden = true;
  else setTimeout(() => { if (!p.classList.contains("open")) p.hidden = true; }, 650);
}
const anyPanelOpen = () => !$("#productPanel").hidden || !$("#bagPanel").hidden || !$("#textPanel").hidden;

// ---------- Loader flower ----------
function buildGrass() {
  const g = $("#loaderGrass");
  const cols = ["#3d9d63", "#7a8a7d", "#57ab72", "#6b7d6c"];
  let html = "";
  for (let i = 0; i < 16; i++) {
    const x = 52 + i * 19 + (i % 3) * 3;
    const hgt = 22 + ((i * 37) % 26);
    const lean = ((i * 13) % 9) - 4;
    html += `<path d="M${x} 228 Q ${x + lean} ${228 - hgt * 0.6} ${x + lean * 1.6} ${228 - hgt}" stroke="${cols[i % 4]}" fill="none"/>`;
  }
  g.innerHTML = html;
}
function updateFlower(p) {
  const stem = $("#loaderStem");
  try {
    const len = stem.getTotalLength();
    stem.style.strokeDasharray = len;
    stem.style.strokeDashoffset = String(len * (1 - clamp(p * 1.35, 0, 1)));
  } catch {}
  $("#leaf1").style.opacity = p > 0.25 ? 1 : 0;
  $("#leaf2").style.opacity = p > 0.45 ? 1 : 0;
  $("#loaderBud").style.opacity = p > 0.55 && p < 0.85 ? 1 : 0;
  $("#loaderPetals").style.opacity = p >= 0.85 ? 1 : 0;
  $("#loaderDrop").style.opacity = p > 0.7 && p < 0.98 ? 1 : 0;
  $("#loaderGrass").style.opacity = 0.35 + p * 0.65;
}
function loaderPhaseKey(p) {
  if (p < 0.16) return "loader.boot";
  if (p < 0.55) return "loader.assets";
  if (p < 0.8) return "loader.compile";
  if (p < 0.96) return "loader.calibrate";
  return "loader.settle";
}

// ---------- Scene ----------
let scene = null, mini = null;
let loaderTarget = 0, loaderShown = 0;
const isOpen = () => dropIsOpen();

async function bootScene() {
  buildGrass();
  const preloadP = startPreload((p) => { loaderTarget = Math.max(loaderTarget, 0.82 + p * 0.16); });
  let resolveSceneReady;
  const sceneReadyP = new Promise((r) => { resolveSceneReady = r; });
  const loaderTimer = setInterval(() => {
    loaderShown += (loaderTarget - loaderShown) * 0.12;
    if (loaderTarget > loaderShown && loaderTarget - loaderShown < 0.002) loaderShown = loaderTarget;
    const pct = Math.round(loaderShown * 100);
    $("#loaderLabel").textContent = t(loaderPhaseKey(loaderShown));
    $("#loaderPct").textContent = pct + "%";
    updateFlower(loaderShown);
  }, 60);

  const slowTimer = setTimeout(() => {
    if (!scene?.ready) showLite("lite.slow");
  }, 60000);

  scene = new WoozScene($("#gl"), {
    onProgress: (p) => { loaderTarget = Math.max(loaderTarget, Math.min(p, 1) * 0.82); },
    onReady: () => { loaderTarget = Math.max(loaderTarget, 0.82); resolveSceneReady?.(); },
    onError: (kind) => { clearTimeout(slowTimer); resolveSceneReady?.(); showLite(kind === "unsupported" ? "lite.unsupported" : "lite.error"); },
    onHotspot: (id) => handleHotspot(id),
    onTapReturn: () => handleTapReturn(),
    onPageFlip: () => playSound("pageflip"),
    onFrame: () => positionLabels(),
    onFootstep: () => playStep(),
    onFirstWalk: () => { localStorage.setItem("wooz_split_seen", "1"); const h = $("#walkHint"); if (h) h.hidden = true; },
    onFirstInteract: () => { if (!state.hintSeen) { state.hintSeen = true; $("#hint").style.opacity = "0.35"; } },
  });
  try { await scene.init(); } catch (e) { console.error(e); showLite("lite.error"); }
  if (scene?.renderer?.domElement) {
    scene.renderer.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); showLite("lite.error"); });
  }
  window.__scene = scene;
  // Gate: the entrance opens only after the room AND every product image are loaded.
  await sceneReadyP;
  if (scene?.ready) {
    await Promise.race([preloadP, new Promise((r) => setTimeout(r, 45000))]);
    try {
      if (!mini) { mini = new Mini3D($("#mini3d")); mini.onSpin = () => $("#dragHint").style.opacity = "0"; }
      const firstColour = scene.garments?.get("splatter")?.keys().next().value;
      const obj = scene.cloneGarment("splatter", firstColour);
      if (obj) { mini.setGarment(obj); mini.renderer.compile(mini.scene, mini.camera); }
    } catch (e) { console.warn("[wooz-clone] mini warmup failed", e); }
    clearTimeout(slowTimer);
    loaderTarget = 1; loaderShown = 1;
    $("#loaderPct").textContent = "100%"; updateFlower(1);
    await new Promise((r) => setTimeout(r, 450));
    clearInterval(loaderTimer);
    $("#loader").dataset.done = "1";
    setTimeout(() => { $("#loader").hidden = true; }, 750);
    showIntro();
  }
}

function showLite(key) {
  $("#liteTitle").textContent = t(key);
  $("#liteCopy").textContent = t("lite.copy");
  $("#lite").hidden = false;
}
$("#liteRetry").addEventListener("click", () => { $("#lite").hidden = true; if (!scene?.ready) location.reload(); });

function showIntro() {
  document.body.classList.add("sale-on");
  if (CONFIG.analyticsId) loadAnalytics();
  $("#infoBtn").closest(".corner-ui").hidden = false;
  $("#moosBtn").hidden = true;
  const intro = $("#intro");
  intro.hidden = false;
  if (isOpen()) {
    $("#introOpen").hidden = false; $("#introClosed").hidden = true;
    $("#introCopy").textContent = t("intro.open");
  } else {
    $("#introOpen").hidden = true; $("#introClosed").hidden = false;
    $("#introClosedText").textContent = t("intro.closed", { date: formatDropDate() });
  }
  scene.setView("exterior", true);
  boardTick();
}

function stepInside(withSound) {
  $("#intro").hidden = true;
  $("#chrome").hidden = false;
  $("#moosBtn").hidden = false;
  state.inside = true;
  setSound(withSound);
  if (withSound) playSound("swoosh");
  $("#hint").hidden = false;
  setTimeout(() => { $("#hint").style.opacity = "0"; setTimeout(() => $("#hint").hidden = true, 600); }, 6500);
  scene.setView("interior");
}

$("#stepBtn").addEventListener("click", () => stepInside(true));
$("#stepMutedBtn").addEventListener("click", () => stepInside(false));
$("#introRemind").addEventListener("click", () => openDropPop(true));

// ---------- Hotspot labels ----------
const labelEls = new Map();
function buildLabels() {
  const wrap = $("#labels");
  wrap.innerHTML = ""; labelEls.clear();
  const defs = [
    ...CONFIG.collections.filter((h) => h !== "totebag").map((h) => ({ id: h, kind: "collection" })),
    { id: "totebag", kind: "fixed" },
    { id: "coffee", kind: "fixed" },
    { id: "lookbook", kind: "fixed" },
  ];
  for (const d of defs) {
    const b = document.createElement("button");
    b.className = "hotspot-label"; b.dataset.hotspot = d.id; b.hidden = true;
    b.innerHTML = `<span class="glow-dot"></span><span class="hotspot-text"></span>`;
    b.addEventListener("click", () => handleHotspot(d.id));
    wrap.appendChild(b);
    labelEls.set(d.id, { el: b, kind: d.kind, textEl: b.querySelector(".hotspot-text") });
  }
  refreshLabelTexts();
}
function refreshLabelTexts() {
  for (const [id, { kind, textEl, el }] of labelEls) {
    if (kind === "collection") {
      const n = state.catalogue[id]?.colours?.length || FALLBACK[id]?.colours?.length || 0;
      const name = CONFIG.collectionLabels[id]?.[i18n.lang] || id;
      textEl.textContent = n === 1 ? t("hover.colours", { name, n }) : t("hover.coloursPlural", { name, n });
    } else if (id === "totebag") textEl.textContent = "Totebag";
    else if (id === "coffee") textEl.textContent = t("spot.coffee");
    else if (id === "lookbook") textEl.textContent = t("spot.lookbook");
    el.setAttribute("aria-label", textEl.textContent);
  }
}
function syncExplore() {
  // Walk mode (circular joystick + drag-look) only in the plain interior: no panels, no chat, no menu, no credits.
  const on = !!scene?.ready && state.inside && !anyPanelOpen()
    && $("#moosPanel").hidden && $("#menuDrawer")?.hidden !== false && $("#credits").hidden && $("#demoCheckout").hidden && $("#universePortal").hidden
    && scene.mode === "interior";
  scene?.setMoveEnabled(on);
  document.body.classList.toggle("walk-on", on);
  const pad = $("#movePad");
  if (pad && pad.hidden === on) pad.hidden = !on;
  const hint = $("#walkHint");
  if (hint) hint.hidden = !(on && !localStorage.getItem("wooz_split_seen"));
}
function positionLabels() {
  syncExplore();
  if (!scene?.ready || !state.inside) return;
  const showBase = !anyPanelOpen() && $("#credits").hidden && scene.mode !== "cinematic" && scene.mode !== "book" && scene.mode !== "exterior";
  const projected = scene.projectHotspots().filter((p) => labelEls.has(p.id) && p.visible);
  // Original shows ONE label at a time, cycling through the glowing spots.
  const active = projected.length ? projected[Math.floor(performance.now() / 3600) % projected.length] : null;
  const inWindow = (performance.now() % 3600) < 2850;
  for (const [, item] of labelEls) item.el.hidden = true;
  if (showBase && active && inWindow) {
    const item = labelEls.get(active.id);
    item.el.hidden = false;
    item.el.style.left = active.x + "px";
    item.el.style.top = active.y + "px";
  }
}

// Left game-panel joystick: roll the knob (mouse / touch / pen). Push direction
// = move direction relative to the view; distance from centre = analog speed.
// Spring back to centre on release. WASD/arrows are handled in scene.js.
const joyVecNow = { x: 0, y: 0 };
function bindJoystick() {
  const base = $("#joyBase"), knob = $("#joyKnob");
  if (!base || !knob) return;
  let activeId = null;
  const maxTravel = () => Math.max(18, base.clientWidth / 2 - knob.offsetWidth / 2 - 5);
  function render(v) {
    const t = maxTravel();
    knob.style.transform = `translate(-50%,-50%) translate(${(v.x * t).toFixed(1)}px,${(-v.y * t).toFixed(1)}px)`;
    base.classList.toggle("active", Math.hypot(v.x, v.y) > 0.05);
    joyVecNow.x = v.x; joyVecNow.y = v.y;
    scene?.setJoyVec(v.x, v.y);
    const label = Math.hypot(v.x, v.y) < 0.05 ? "Stopped" : `${v.y > 0.3 ? "Forward" : v.y < -0.3 ? "Back" : ""} ${v.x > 0.3 ? "right" : v.x < -0.3 ? "left" : ""}`.trim();
    base.setAttribute("aria-valuetext", label || "Stopped");
    base.setAttribute("aria-valuenow", String(Math.round(Math.hypot(v.x, v.y) * 10) / 10));
  }
  function vecFromPointer(e) {
    const r = base.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / maxTravel();
    let dy = -((e.clientY - (r.top + r.height / 2)) / maxTravel());
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    return { x: dx, y: dy };
  }
  function release(e) {
    if (activeId === null || (e && e.pointerId !== undefined && e.pointerId !== activeId)) return;
    activeId = null;
    knob.classList.add("spring");
    render({ x: 0, y: 0 });
  }
  base.addEventListener("pointerdown", (e) => {
    if (activeId !== null) return;
    e.preventDefault();
    activeId = e.pointerId;
    try { base.setPointerCapture(e.pointerId); } catch {}
    knob.classList.remove("spring");
    render(vecFromPointer(e));
  });
  base.addEventListener("pointermove", (e) => { if (e.pointerId === activeId) render(vecFromPointer(e)); });
  base.addEventListener("pointerup", release);
  base.addEventListener("pointercancel", release);
  base.addEventListener("lostpointercapture", release);
  base.addEventListener("contextmenu", (e) => e.preventDefault());
  base.addEventListener("blur", () => release());
  window.addEventListener("blur", release);
  $("#joyReset")?.addEventListener("click", () => { release(); scene?.resetExploreView(); });
}
bindJoystick();

async function handleHotspot(id) {
  if (!state.inside) { stepInside(false); }
  playSound("swoosh");
  if (CONFIG.collections.includes(id)) {
    await openProduct(id);
    return;
  }
  if (id === "coffee") {
    scene.startCinematic();
    $("#credits").hidden = false;
    document.body.classList.add("sale-on");
    return;
  }
  if (id === "lookbook") {
    scene.openBook();
    toast(t("spot.lookbook"));
    return;
  }
  if (id === "board") { openDropPop(false); return; }
  if (id === "moos") { openMoos(); return; }
}

function handleTapReturn() {
  if (!$("#credits").hidden || scene.mode === "cinematic") {
    const wasCinematic = scene.mode === "cinematic";
    scene.stopCinematic();
    $("#credits").hidden = true;
    if (wasCinematic && state.inside) scene.setView("interior");
    return;
  }
  if (scene._bookOpen) { scene.flipPage(); return; }
}
$("#credits").addEventListener("click", handleTapReturn);

// ---------- Product panel ----------
const brandTitle = (t) => (t || "").replace(/^Wooz\b/, "LessBusy");
function moneyHTML(price, compareAt) {
  const p = i18n.money(price.amount, price.currencyCode);
  if (compareAt && parseFloat(compareAt.amount) > parseFloat(price.amount)) {
    return `<span class="price-was">${i18n.money(compareAt.amount, compareAt.currencyCode)}</span><span class="price-now">${p}</span>`;
  }
  return `<span class="price-now">${p}</span>`;
}
function variantFor(colour, size) {
  return state.product?.variants?.edges?.map((e) => e.node).find((v) =>
    v.selectedOptions.some((o) => o.name.toLowerCase() === "color" && o.value === colour) &&
    (!size || v.selectedOptions.some((o) => o.name.toLowerCase() === "size" && o.value === size)));
}
function variantAvailable(colour, size) {
  return !!variantFor(colour, size)?.availableForSale;
}

async function openProduct(handle, opts = {}) {
  const idx = CONFIG.collections.indexOf(handle);
  state.productHandle = handle;
  state.productIndex = idx >= 0 ? idx : 0;
  state.selColour = null; state.selSize = null; state.view = "3d"; state.photoIndex = 0;
  toggleClockPop(false);
  $("#dropPop").hidden = true;
  showPanel("#productPanel");
  hidePanel("#bagPanel"); hidePanel("#textPanel", true);
  if (opts.camera !== false && scene) {
    const view = handle === "totebag" ? "totebag" : handle;
    if (scene.views()[view]) scene.setView(view);
  }
  $("#prodIndex").textContent = String(state.productIndex + 1).padStart(2, "0");
  $("#prodIndexTotal").textContent = String(CONFIG.collections.length).padStart(2, "0");
  $("#prodCollection").textContent = CONFIG.collectionLabels[handle]?.[i18n.lang] || handle;
  $("#prodTitle").textContent = state.catalogue[handle]?.title || handle;
  $("#prodError").hidden = true;
  $("#prodDesc").textContent = "…";
  renderViewToggle();

  try {
    const product = await shopify.getProduct(handle);
    // localized description overlay (original behaviour; falls back to default html)
    const desc = await shopify.getDescription(handle, i18n.lang).catch(() => null);
    state.product = product;
    if (state.productHandle !== handle) return;
    const colours = product.options.find((o) => o.name.toLowerCase() === "color")?.values || [];
    const sizes = product.options.find((o) => o.name.toLowerCase() === "size")?.values || [];
    state.selColour = colours[0] || null;
    state.selSize = sizes.length === 1 ? sizes[0] : null;
    state.catalogue[handle] = {
      title: product.title, price: product.priceRange.minVariantPrice.amount,
      was: product.compareAtPriceRange?.minVariantPrice?.amount, currencyCode: product.priceRange.minVariantPrice.currencyCode,
      colours, sizes,
    };
    $("#prodDesc").innerHTML = desc || product.descriptionHtml || "";
    if (scene) scene.setGarmentColour(handle, state.selColour);
    refreshLabelTexts();
    renderProduct();
  } catch (e) {
    console.error("[wooz-clone] product load failed", e);
    $("#prodError").textContent = t("product.error");
    $("#prodError").hidden = false;
    const fb = FALLBACK[handle];
    if (fb) {
      state.product = null;
      state.selColour = fb.colours[0]; state.selSize = fb.sizes.length === 1 ? fb.sizes[0] : null;
      renderFallbackProduct(fb);
    }
  }
}

function renderFallbackProduct(fb) {
  $("#prodTitle").textContent = fb.title;
  $("#prodPrice").innerHTML = `<span class="price-off">−${discountPct(fb.price, fb.was)}%</span> ` + moneyHTML({ amount: fb.price, currencyCode: fb.currencyCode }, { amount: fb.was, currencyCode: fb.currencyCode });
  $("#colourName").textContent = state.selColour;
  $("#colourRow").innerHTML = fb.colours.map((c) => `<button class="colour-swatch" role="radio" aria-checked="${c === state.selColour}" aria-label="${c}" data-colour="${c}" style="background:${CONFIG.colourHex[c] || "#ccc"}"></button>`).join("");
  $("#sizeRow").innerHTML = fb.sizes.map((s) => `<button class="size-btn" role="radio" aria-checked="${s === state.selSize}" data-size="${s}">${s}</button>`).join("");
  bindOptionButtons();
  updateAddCta({ amount: fb.price, currencyCode: fb.currencyCode }, { amount: fb.was, currencyCode: fb.currencyCode });
  setView("3d", true);
}

function currentPriceVariant() {
  if (!state.product) return null;
  return variantFor(state.selColour, state.selSize) || variantFor(state.selColour, null);
}
function renderProduct() {
  const p = state.product; if (!p) return;
  $("#prodTitle").textContent = brandTitle(p.title);
  const colours = p.options.find((o) => o.name.toLowerCase() === "color")?.values || [];
  const sizes = p.options.find((o) => o.name.toLowerCase() === "size")?.values || [];
  const v = currentPriceVariant();
  const pct = v ? discountPct(v.price.amount, v.compareAtPrice?.amount) : 0;
  $("#prodPrice").innerHTML = (pct ? `<span class="price-off">−${pct}%</span> ` : "") + (v ? moneyHTML(v.price, v.compareAtPrice) : "");
  $("#colourName").textContent = state.selColour || "";
  const colourRow = $("#colourRow");
  colourRow.innerHTML = colours.map((c, i) => {
    const anyAvail = sizes.some((s) => variantAvailable(c, s));
    return `<button class="colour-swatch" role="radio" aria-checked="${c === state.selColour}" aria-label="${c}${anyAvail ? "" : t("product.soldOutSuffix")}" data-colour="${c}" style="background:${CONFIG.colourHex[c] || CONFIG.colourHexFallback?.[i] || "#c9c9c9"}">${anyAvail ? "" : '<span class="slash"></span>'}</button>`;
  }).join("");
  $("#sizeHint").textContent = state.selSize || t("product.pickFit");
  $("#sizeRow").innerHTML = sizes.map((s) => {
    const avail = variantAvailable(state.selColour, s);
    return `<button class="size-btn" role="radio" aria-checked="${s === state.selSize}" aria-label="${t("product.sizeAria", { size: s })}${avail ? "" : t("product.soldOutSuffix")}" data-size="${s}" ${avail ? "" : "disabled"}>${s}</button>`;
  }).join("");
  bindOptionButtons();
  updateAddCta(v?.price, v?.compareAtPrice);
  setView(state.view, true);
  if (state.view === "3d") mountMiniGarment();
}

function bindOptionButtons() {
  $$("#colourRow .colour-swatch").forEach((b) => b.addEventListener("click", () => selectColour(b.dataset.colour)));
  $$("#sizeRow .size-btn").forEach((b) => b.addEventListener("click", () => selectSize(b.dataset.size)));
}
function selectColour(c) {
  state.selColour = c;
  if (state.product) {
    const sizes = state.product.options.find((o) => o.name.toLowerCase() === "size")?.values || [];
    if (state.selSize && !variantAvailable(c, state.selSize)) state.selSize = sizes.length === 1 ? sizes[0] : null;
    // jump photo to variant image when available (original behaviour)
    const variant = variantFor(c, state.selSize);
    const imgUrl = variant?.image?.url;
    if (imgUrl) {
      const imgs = state.product.images.edges.map((e) => e.node.url);
      const idx = imgs.findIndex((u) => u.split("?")[0] === imgUrl.split("?")[0]);
      if (idx >= 0) state.photoIndex = idx;
    }
  }
  if (scene) scene.setGarmentColour(state.productHandle, c);
  const hex = CONFIG.colourHex[c];
  if (hex) {
    const n = parseInt(hex.slice(1), 16);
    $("#mediaCard").style.setProperty("--media-tint", `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},0.16)`);
  }
  renderProduct();
}
function selectSize(s) { state.selSize = s; renderProduct(); }

function updateAddCta(price, compareAt, status = "idle") {
  const btn = $("#addBtn");
  const label = $("#addLabel"), summary = $("#addSummary"), priceEl = $("#addPrice");
  const sizes = state.product?.options.find((o) => o.name.toLowerCase() === "size")?.values || FALLBACK[state.productHandle]?.sizes || [];
  const multiSize = sizes.length > 1;
  const variant = state.product ? variantFor(state.selColour, state.selSize) : null;
  const anyAvailable = state.product ? state.product.variants.edges.some((e) => e.node.availableForSale && (!state.selColour || e.node.selectedOptions.some((o) => o.value === state.selColour))) : true;
  btn.disabled = false;
  if (!state.product && !FALLBACK[state.productHandle]) { label.textContent = t("product.loading"); }
  else if (status === "adding") { label.textContent = t("product.adding"); btn.disabled = true; }
  else if (status === "added") { label.textContent = t("product.added"); }
  else if (!anyAvailable) { label.textContent = t("product.soldOut"); btn.disabled = true; }
  else if (multiSize && !state.selSize) { label.textContent = t("product.selectSize"); }
  else { label.textContent = t("product.add"); }
  summary.textContent = [state.selColour, multiSize ? state.selSize : (state.selSize || "")].filter(Boolean).join(" · ");
  priceEl.innerHTML = price ? moneyHTML(price, compareAt) : "";
  btn.dataset.variantId = variant?.id || "";
}

$("#addBtn").addEventListener("click", async () => {
  const btn = $("#addBtn");
  if (btn.disabled) return;
  const sizes = state.product?.options.find((o) => o.name.toLowerCase() === "size")?.values || [];
  if (sizes.length > 1 && !state.selSize) {
    // shake sizes + focus first available
    $("#sizeRow").animate([{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 260 });
    $("#sizeRow .size-btn:not(:disabled)")?.focus();
    return;
  }
  const variant = variantFor(state.selColour, state.selSize);
  if (!variant) { toast(t("product.soldOut")); return; }
  updateAddCta(variant.price, variant.compareAtPrice, "adding");
  try {
    state.cart = await shopify.addToCart(variant.id, state.cart);
    updateBagBadge();
    updateAddCta(variant.price, variant.compareAtPrice, "added");
    toast(t("product.added"));
    playSound("swoosh");
    setTimeout(() => renderProduct(), 1400);
  } catch (e) {
    console.error("[wooz-clone] add failed", e);
    updateAddCta(variant.price, variant.compareAtPrice);
    toast(t("product.error"));
  }
});

const MINI_YAW = { splatter: -0.55, hoodie: 1.78, polo: -0.85, longsleeve: -1.15, totebag: -0.35 };
function mountMiniGarment() {
  if (!mini) { mini = new Mini3D($("#mini3d")); mini.onSpin = () => $("#dragHint").style.opacity = "0"; }
  mini._resize();
  const obj = scene?.cloneGarment(state.productHandle, state.selColour);
  if (obj) { mini.setGarment(obj); mini.rotationY = MINI_YAW[state.productHandle] ?? -0.5; }
  else {
    const img = photoList()[0]?.url;
    if (img) mini.setImage(shopifyImg(img, 1000));
  }
  $("#dragHint").style.opacity = "";
}
function renderViewToggle() {
  $$(".view-opt").forEach((b) => {
    const active = b.dataset.view === state.view;
    b.classList.toggle("active", active); b.setAttribute("aria-checked", String(active));
  });
}
function setView(view, silent = false) {
  state.view = view;
  renderViewToggle();
  const is3d = view === "3d";
  $("#mini3dWrap").hidden = !is3d;
  $("#photoWrap").hidden = is3d;
  $("#photoThumbs").hidden = is3d;
  if (!is3d) renderPhotos();
  else if (!silent) mountMiniGarment();
}
$$(".view-opt").forEach((b) => b.addEventListener("click", () => { setView(b.dataset.view); playSound("pageflip"); }));

function shopifyImg(url, width) {
  if (!url || !url.includes("cdn.shopify.com") || /[?&]width=/.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + "width=" + width;
}
function photoList() {
  if (state.product?.images?.edges?.length) return state.product.images.edges.map((e) => e.node);
  const fb = FALLBACK[state.productHandle];
  return fb ? [{ url: `https://cdn.shopify.com/s/files/1/0586/5727/6113/products/IMG_7573.png?v=1632127704`, altText: fb.title }] : [];
}
function renderPhotos() {
  const imgs = photoList();
  if (!imgs.length) return;
  state.photoIndex = clamp(state.photoIndex, 0, imgs.length - 1);
  const cur = imgs[state.photoIndex];
  const stage = $("#photoStage");
  stage.innerHTML = `<img src="${shopifyImg(cur.url, 1000)}" decoding="async" alt="${t("product.photoAlt", { title: state.product?.title || "", i: state.photoIndex + 1 })}" draggable="false"/>`;
  $("#photoIdx").textContent = state.photoIndex + 1;
  $("#photoTotal").textContent = imgs.length;
  const thumbs = $("#photoThumbs");
  thumbs.innerHTML = imgs.map((im, i) => `<button class="photo-thumb" role="tab" aria-selected="${i === state.photoIndex}" data-i="${i}" aria-label="${t("product.photo", { i: i + 1 })}"><img src="${shopifyImg(im.url, 1000)}" alt="" decoding="async"/></button>`).join("");
  thumbs.querySelectorAll(".photo-thumb").forEach((b) => b.addEventListener("click", () => { state.photoIndex = Number(b.dataset.i); renderPhotos(); playSound("pageflip"); }));
  thumbs.children[state.photoIndex]?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  // zoom toggle on stage click (desktop click-zoom like original PhotoSwipe)
  stage.onclick = (ev) => {
    const img = stage.querySelector("img"); if (!img) return;
    const zoomed = img.dataset.zoom === "1";
    img.dataset.zoom = zoomed ? "" : "1";
    img.style.transform = zoomed ? "" : "scale(1.9)";
    if (!zoomed) {
      const r = stage.getBoundingClientRect();
      img.style.transformOrigin = `${((ev.clientX - r.left) / r.width) * 100}% ${((ev.clientY - r.top) / r.height) * 100}%`;
      img.style.cursor = "zoom-out";
    } else img.style.cursor = "zoom-in";
  };
  stage.style.cursor = "zoom-in";
}
$("#photoPrev").addEventListener("click", () => { const n = photoList().length; state.photoIndex = (state.photoIndex - 1 + n) % n; renderPhotos(); playSound("pageflip"); });
$("#photoNext").addEventListener("click", () => { const n = photoList().length; state.photoIndex = (state.photoIndex + 1) % n; renderPhotos(); playSound("pageflip"); });
$("#photoClose").addEventListener("click", () => setView("3d"));
$("#prodPrev").addEventListener("click", () => cycleProduct(-1));
$("#prodNext").addEventListener("click", () => cycleProduct(1));
function cycleProduct(dir) {
  const n = CONFIG.collections.length;
  const next = CONFIG.collections[(state.productIndex + dir + n) % n];
  openProduct(next);
}
$("#prodClose").addEventListener("click", () => { hidePanel("#productPanel"); if (state.productHandle) scene?.setGarmentColour(state.productHandle, null); scene?.setView("interior"); });
$("#prodBagBtn").addEventListener("click", () => openBag(true));
$("#productPanel").addEventListener("keydown", (e) => {
  if (state.view !== "3d" || !mini) return;
  if (e.key === "ArrowLeft") { mini.rotationY -= 0.35; e.preventDefault(); }
  if (e.key === "ArrowRight") { mini.rotationY += 0.35; e.preventDefault(); }
});

// ---------- Bag ----------
function cartLines() { return state.cart?.lines?.edges?.map((e) => e.node) || []; }
function cartCount() { return cartLines().reduce((a, l) => a + l.quantity, 0); }
function updateBagBadge() {
  const n = cartCount();
  $("#bagCount").textContent = n;
  const lbl = n === 1 ? t("bag.open", { n }) : t("bag.openPlural", { n });
  $("#bagBtn").setAttribute("aria-label", lbl);
  $("#prodBagBtn").setAttribute("aria-label", lbl);
}
async function openBag(fromProduct = false) {
  state.bagFromProduct = fromProduct;
  $("#bagBack").hidden = !fromProduct;
  hidePanel("#productPanel");
  showPanel("#bagPanel");
  renderBag();
}
function renderBag() {
  const lines = cartLines();
  const empty = lines.length === 0;
  $("#bagEmpty").hidden = !empty;
  $("#bagLines").hidden = empty;
  $("#bagFoot").hidden = empty;
  if (empty) return;
  const wrap = $("#bagLines");
  wrap.innerHTML = "";
  let subtotal = 0;
  lines.forEach((line) => {
    const v = line.merchandise;
    const price = parseFloat(v.price.amount) * line.quantity;
    subtotal += price;
    const row = document.createElement("div");
    row.className = "bag-line";
    row.innerHTML = `
      <img src="${(v.image?.url || v.product?.featuredImage?.url) ? shopifyImg(v.image?.url || v.product.featuredImage.url, 1000) : ""}" alt=""/>
      <div class="bag-line-main">
        <p class="bag-line-title">${brandTitle(v.product.title)}</p>
        <p class="bag-line-variant">${v.selectedOptions.map((o) => o.value).join(" · ")}</p>
        <div class="qty-row">
          <button class="qty-btn" data-act="dec" aria-label="${t("bag.decrease", { title: v.product.title })}">−</button>
          <span>${line.quantity}</span>
          <button class="qty-btn" data-act="inc" aria-label="${t("bag.increase", { title: v.product.title })}">+</button>
          <button class="bag-remove" data-act="rem">${i18n.lang === "nl" ? "Verwijder" : "Remove"}</button>
        </div>
      </div>
      <div class="bag-line-price">${i18n.money(v.price.amount, v.price.currencyCode)}</div>`;
    row.querySelector('[data-act="inc"]').addEventListener("click", () => updateQty(line, line.quantity + 1));
    row.querySelector('[data-act="dec"]').addEventListener("click", () => updateQty(line, line.quantity - 1));
    row.querySelector('[data-act="rem"]').addEventListener("click", async () => {
      try { state.cart = await shopify.removeFromCart(state.cart, line.id); updateBagBadge(); renderBag(); } catch {}
    });
    wrap.appendChild(row);
  });
  $("#bagSubtotal").textContent = i18n.money(subtotal.toFixed(2), lines[0]?.merchandise?.price?.currencyCode || "EUR");
}
async function updateQty(line, qty) {
  try {
    state.cart = qty <= 0
      ? await shopify.removeFromCart(state.cart, line.id)
      : await shopify.updateLineQty(state.cart, line.id, qty);
    updateBagBadge(); renderBag();
  } catch (e) { console.error(e); }
}
$("#bagBtn").addEventListener("click", openBag);
$("#bagClose").addEventListener("click", () => hidePanel("#bagPanel"));
$("#bagBack").addEventListener("click", () => {
  hidePanel("#bagPanel");
  if (state.bagFromProduct && state.productHandle) setTimeout(() => showPanel("#productPanel"), 350);
});
$("#bagExplore").addEventListener("click", () => { hidePanel("#bagPanel"); scene?.setView("interior"); });

// Demo checkout: never leaves the site, no real payment (replaces live checkout entirely)
function openDemoCheckout() {
  const lines = cartLines();
  if (!lines.length) return;
  const wrap = $("#demoLines");
  wrap.innerHTML = "";
  let total = 0;
  lines.forEach((line) => {
    const v = line.merchandise;
    const lineTotal = parseFloat(v.price.amount) * line.quantity;
    total += lineTotal;
    const row = document.createElement("div");
    row.className = "demo-line";
    row.innerHTML = `<span>${brandTitle(v.product.title)}<span class="dim"> · ${v.selectedOptions.map((o) => o.value).join(" · ")} × ${line.quantity}</span></span><strong>${i18n.money(lineTotal.toFixed(2), v.price.currencyCode)}</strong>`;
    wrap.appendChild(row);
  });
  $("#demoTotal").textContent = i18n.money(total.toFixed(2), lines[0]?.merchandise?.price?.currencyCode || "EUR");
  $("#demoFormWrap").hidden = false;
  $("#demoSuccess").hidden = true;
  $("#demoCheckout").hidden = false;
}
function closeDemoCheckout() { $("#demoCheckout").hidden = true; }
$("#bagCheckout").addEventListener("click", openDemoCheckout);
$("#demoClose").addEventListener("click", closeDemoCheckout);
$("#demoDone").addEventListener("click", closeDemoCheckout);
$("#demoForm").addEventListener("submit", (e) => {
  e.preventDefault();
  $("#demoOrderNo").textContent = "LB-" + String(Date.now()).slice(-6);
  $("#demoFormWrap").hidden = true;
  $("#demoSuccess").hidden = false;
  state.cart = null;
  shopify.saveLocalCart(null);
  updateBagBadge(); renderBag();
  e.target.reset();
});

// ---------- Menu + text panels ----------
const drawer = $("#menuDrawer");
function setMenu(open) {
  drawer.hidden = !open;
  $("#menuBtn").setAttribute("aria-expanded", String(open));
  if (open) {
    hidePanel("#bagPanel");
    if (!$("#productPanel").hidden) { hidePanel("#productPanel"); if (state.productHandle) scene?.setGarmentColour(state.productHandle, null); }
    toggleClockPop(false);
    requestAnimationFrame(() => drawer.classList.add("open"));
  }
  else drawer.classList.remove("open");
}
$("#menuBtn").addEventListener("click", () => setMenu(drawer.hidden || !drawer.classList.contains("open")));
$("#menuClose").addEventListener("click", () => setMenu(false));
$$("[data-menu-page]").forEach((b) => b.addEventListener("click", () => openTextPage(b.dataset.menuPage)));
function openTextPage(page) {
  state.textPage = page;
  const title = $("#textTitle"), body = $("#textBody");
  title.textContent = t("about.title");
  body.innerHTML = `<p>${t("about.p1")}</p><p>${t("about.p2")}</p><p class="about-tagline"><strong>${t("about.quote")}</strong></p>`;
  $("#textPanel").setAttribute("aria-label", title.textContent);
  hidePanel("#productPanel"); hidePanel("#bagPanel");
  showPanel("#textPanel");
  setMenu(false); // drawer must never cover the text panel (any viewport width)
}
$(".text-close").addEventListener("click", () => hidePanel("#textPanel"));

// ---------- Another Universe hub (every Lokesh & Riyaz project as a category box) ----------
const universePortal = $("#universePortal");
const UNIVERSES = [
  { slug: "lessbusy", name: "LessBusy Flagship", cat: "shop", catLabel: "Shop · 3D World", desc: "Walk the LessBusy digital flagship in 3D. Wear less. Mean more.", href: "https://lessbusy.vercel.app/", img: "assets/portal/lessbusy.jpg", alt: "Inside the LessBusy digital flagship store \u2014 wood walls, racks and a mannequin in a green hoodie", accent: "#5b9bff" },
  { slug: "shoeforge", name: "Shoe Forge", cat: "create", catLabel: "Create · 3D Design", desc: "Design your own sneaker, part by part, in real 3D.", href: "https://shoe-forge-lokesh.vercel.app/", img: "assets/portal/shoe-forge.jpg", alt: "Shoe Forge studio \u2014 Air Jordan 1 High being designed part by part", accent: "#c8f23f" },
  { slug: "movieverse", name: "MovieVerse", cat: "watch", catLabel: "Watch & Book", desc: "Cinematic ticket booking for Tamil, Telugu & Indian cinema.", href: "https://movieverse-ticket-booking.vercel.app/", img: "assets/portal/movieverse.jpg", alt: "MovieVerse by Lokesh \u2014 where are you watching? Pick your city", accent: "#f5c518" },
  { slug: "forgeclone", name: "Forge Clone", cat: "create", catLabel: "Create · AI Video", desc: "Clone any viral video with AI agents \u2014 shots, pacing & captions.", href: "https://forge-clone-in.vercel.app/", img: "assets/portal/forge-clone.jpg", alt: "Forge Clone \u2014 clone any viral video with AI agents", accent: "#ff4d6d" },
  { slug: "residence", name: "CasaGrand by Lokesh", cat: "live", catLabel: "Live · Residences", desc: "New waterfront residences in Chennai \u2014 explore Zone A.", href: "https://residence-com.vercel.app/CasaGrand/Zone_A", img: "assets/portal/residence.jpg", alt: "Casa Grand by Lokesh \u2014 new waterfront residences in Chennai", accent: "#d8c3a5" },
  { slug: "forgediscord", name: "Forge Discord", cat: "community", catLabel: "Community · Chat", desc: "A chat server you run yourself \u2014 channels, voice & encrypted DMs.", href: "https://forge-discord-website.vercel.app/", img: "assets/portal/forge-discord.jpg", alt: "Forge Discord \u2014 a chat server you run yourself", accent: "#a78bfa" },
  { slug: "youcan", name: "YouCan", cat: "fit", catLabel: "Fitness · Tracker", desc: "A free, private gym tracker \u2014 workouts, routines & nutrition.", href: "https://youcan2.vercel.app/", img: "assets/portal/youcan.jpg", alt: "YouCan gym tracker \u2014 today\u2019s push-day workout", accent: "#f4a261" },
];
const HUB_FILTERS = [
  ["all", "All universes"], ["create", "Create"], ["shop", "Shop & Worlds"],
  ["watch", "Watch & Book"], ["live", "Live"], ["community", "Community"], ["fit", "Fitness"],
];
let hubBuilt = false;
function renderHub() {
  const grid = $("#hubGrid");
  if (!grid) return;
  grid.innerHTML = UNIVERSES.map((u) => `
    <a class="hub-card" href="${u.href}" target="_blank" rel="noopener" data-cat="${u.cat}" data-slug="${u.slug}" style="--card-accent:${u.accent}" aria-label="Open ${u.name} in a new tab">
      <span class="hub-thumb"><img src="${u.img}" alt="${u.alt}" loading="lazy" decoding="async"/><span class="hub-open-pill">Open \u2197</span></span>
      <span class="hub-meta"><span class="hub-cat">${u.catLabel}</span><strong>${u.name}</strong><small>${u.desc}</small></span>
    </a>`).join("");
  $("#hubFilters").innerHTML = HUB_FILTERS.map(([k, label], i) => `<button type="button" class="hub-filter${i === 0 ? " active" : ""}" data-filter="${k}" aria-pressed="${i === 0}">${label}</button>`).join("");
  $$("#hubFilters .hub-filter").forEach((b) => b.addEventListener("click", () => setHubFilter(b.dataset.filter)));
  hubBuilt = true;
}
function setHubFilter(k) {
  $$("#hubFilters .hub-filter").forEach((b) => { const on = b.dataset.filter === k; b.classList.toggle("active", on); b.setAttribute("aria-pressed", String(on)); });
  let n = 0;
  $$("#hubGrid .hub-card").forEach((c) => { const show = k === "all" || c.dataset.cat === k; c.hidden = !show; if (show) n++; });
  const hint = $("#universeHint");
  if (hint) hint.textContent = `${n} universe${n === 1 ? "" : "s"} \u00b7 opens in a new tab \u00b7 Esc to close`;
}
function openUniverse() {
  if (!hubBuilt) renderHub();
  universePortal.dataset.theme = "hub";
  setMenu(false);
  toggleClockPop(false);
  $("#dropPop").hidden = true;
  universePortal.hidden = false;
  requestAnimationFrame(() => universePortal.classList.add("open"));
  scene?.setMood("happy");
  setTimeout(() => $("#universeClose")?.focus({ preventScroll: true }), 80);
  syncExplore();
}
function closeUniverse() {
  if (universePortal.hidden) return;
  universePortal.classList.remove("open");
  setTimeout(() => { universePortal.hidden = true; syncExplore(); }, 380);
  $("#menuBtn")?.focus({ preventScroll: true });
}
$("#universeOpenBtn")?.addEventListener("click", openUniverse);
$("#universeClose")?.addEventListener("click", closeUniverse);
$$("[data-universe-close]").forEach((el) => el.addEventListener("click", closeUniverse));

// ---------- Clock ----------
let clockMode = "live"; // live | manual | playing
let manualMinutes = 18 * 60, playStart = 0, playBase = 0, holdTimer = null;
function currentMinutes() {
  if (clockMode === "live") { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  if (clockMode === "playing") return (playBase + (performance.now() - playStart) / 1000) % 1440; // a day in 24s
  return manualMinutes;
}
function fmtTime(min) { const h = Math.floor(min / 60) % 24, m = Math.floor(min % 60); return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; }
function updateClockAria() { $("#clockBtn")?.setAttribute("aria-label", t("clock.aria", { time: fmtTime(currentMinutes()) })); }
function updateClockUI() {
  const mins = currentMinutes();
  const time = fmtTime(mins);
  $("#clockText").textContent = time;
  $("#clockPhase").textContent = t(phaseForHour(mins / 60));
  const icon = $("#clockIcon");
  const h = mins / 60;
  icon.textContent = h < 5.5 || h >= 20 ? "🌙" : "☀️";
  // circular dial
  const dt = $("#dialTime"); if (dt) dt.textContent = time;
  const ds = $("#dialStatus");
  if (ds) ds.textContent = clockMode === "live" ? "LIVE" : clockMode === "playing" ? t("clock.playing") : t(phaseForHour(h)).toUpperCase();
  const knob = $("#dialKnob");
  if (knob) {
    const a = (mins / 1440) * Math.PI * 2;
    knob.style.left = `${50 + Math.sin(a) * 43}%`;
    knob.style.top = `${50 - Math.cos(a) * 43}%`;
    const ki = $("#dialKnobIcon"); if (ki) ki.textContent = h < 5.5 || h >= 20 ? "🌙" : "☀️";
  }
  const nowBtn = $("#clockNow");
  if (nowBtn) nowBtn.setAttribute("aria-disabled", String(clockMode === "live"));
  updateClockAria();
}
setInterval(() => { updateClockUI(); if (scene?.ready) scene.applyTimeOfDay(currentMinutes() / 60); }, 1000);
setInterval(updateClockUI, 15000);
let holdStart = 0, holdFast = null;
$("#clockBtn").addEventListener("pointerdown", () => {
  holdStart = Date.now();
  holdFast = setInterval(() => {
    if (Date.now() - holdStart > 450) {
      clockMode = "manual";
      manualMinutes = (currentMinutes() + 12) % 1440; // fast-forward ~12 min per tick
      updateClockUI(); scene?.applyTimeOfDay(manualMinutes / 60);
    }
  }, 90);
});
$("#clockBtn").addEventListener("pointerup", (e) => {
  if (holdFast) { clearInterval(holdFast); holdFast = null; }
  if (Date.now() - holdStart < 450) toggleClockPop();
});
$("#clockBtn").addEventListener("click", (e) => e.preventDefault());
function toggleClockPop(force) {
  const pop = $("#clockPop");
  const open = force !== undefined ? force : pop.hidden;
  pop.hidden = !open;
  $("#clockBtn").setAttribute("aria-expanded", String(open));
  if (open) updateClockUI();
}
// Circular dial drag: angle around the ring maps to time of day (00 at top, clockwise).
(() => {
  const dial = $("#clockDial"); if (!dial) return;
  let dragging = false;
  const setFromEvent = (e) => {
    const r = dial.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    let a = Math.atan2(dx, -dy); if (a < 0) a += Math.PI * 2;
    clockMode = "manual";
    manualMinutes = Math.round((a / (Math.PI * 2)) * 1440) % 1440;
    const pb = $("#clockPlay"); pb.setAttribute("aria-pressed", "false"); pb.querySelector("span").textContent = t("clock.play");
    updateClockUI(); scene?.applyTimeOfDay(manualMinutes / 60);
  };
  dial.addEventListener("pointerdown", (e) => { dragging = true; dial.setPointerCapture(e.pointerId); setFromEvent(e); });
  dial.addEventListener("pointermove", (e) => { if (dragging) setFromEvent(e); });
  dial.addEventListener("pointerup", () => { dragging = false; });
})();
$("#clockNow").addEventListener("click", () => {
  clockMode = "live";
  $("#clockPlay").setAttribute("aria-pressed", "false"); $("#clockPlay").querySelector("span").textContent = t("clock.play");
  updateClockUI(); if (scene?.ready) scene.applyTimeOfDay(currentMinutes() / 60);
});
$("#clockPlay").addEventListener("click", function () {
  const btn = this;
  if (clockMode === "playing") {
    clockMode = "manual"; manualMinutes = currentMinutes();
    btn.setAttribute("aria-pressed", "false"); btn.querySelector("span").textContent = t("clock.play");
  } else {
    playBase = currentMinutes(); playStart = performance.now(); clockMode = "playing";
    btn.setAttribute("aria-pressed", "true"); btn.querySelector("span").textContent = t("clock.pause");
  }
  updateClockUI();
});

// ---------- Sound toggle ----------
$("#soundBtn").addEventListener("click", () => setSound(!soundOn));

// ---------- Drop board + calendar ----------
function boardTick(force = false) {
  if (!scene?.ready) return;
  const now = Date.now();
  const diff = Math.max(0, DROP_UTC.getTime() - now);
  const open = diff <= 0;
  const days = Math.floor(diff / 864e5), hours = Math.floor(diff / 36e5) % 24, min = Math.floor(diff / 6e4) % 60, sec = Math.floor(diff / 1e3) % 60;
  scene.drawBoard({ open, days, hours, min, sec, labels: { calendar: t("board.calendar"), remind: t("board.remind"), flaps: t("board.flaps") } });
}
setInterval(() => boardTick(), 1000);

function icsEscape(s) { return String(s).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,"); }
function utcStamp(d) { return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z"; }
function buildICS(mode) {
  const start = DROP_UTC;
  const end = new Date(start.getTime() + 3600e3);
  const alarms = mode === "early"
    ? `\r\nBEGIN:VALARM\r\nTRIGGER:-P1D\r\nACTION:DISPLAY\r\nDESCRIPTION:${icsEscape(t("drop.gcalTitle"))}\r\nEND:VALARM\r\nBEGIN:VALARM\r\nTRIGGER:-PT1H\r\nACTION:DISPLAY\r\nDESCRIPTION:${icsEscape(t("drop.gcalTitle"))}\r\nEND:VALARM`
    : `\r\nBEGIN:VALARM\r\nTRIGGER:-PT0S\r\nACTION:DISPLAY\r\nDESCRIPTION:${icsEscape(t("drop.gcalTitle"))}\r\nEND:VALARM`;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LessBusy//Sale Drop//EN", "BEGIN:VEVENT",
    `UID:lessbusy-sale-drop-2026@lessbusy`, `DTSTAMP:${utcStamp(new Date())}`, `DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`,
    `SUMMARY:${icsEscape(t("drop.gcalTitle"))}`, `DESCRIPTION:${icsEscape(t("drop.gcalDetails"))}`, `LOCATION:LessBusy Studio`,
...alarms.split("\r\n"), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}
function googleCalUrl(mode) {
  const start = utcStamp(DROP_UTC), end = utcStamp(new Date(DROP_UTC.getTime() + 3600e3));
  const p = new URLSearchParams({ action: "TEMPLATE", text: t("drop.gcalTitle"), dates: `${start}/${end}`, details: t("drop.gcalDetails"), location: "LessBusy Studio" });
  return `https://calendar.google.com/calendar/render?${p}`;
}
function openDropPop(remindFirst = false) {
  $("#dropPopTitle").textContent = t(remindFirst ? "drop.remindTitle" : "drop.calendarTitle");
  $("#dropOpens").textContent = t("drop.opens", { date: formatDropDate() });
  $("#dropPop").hidden = false;
}
$("#dropClose").addEventListener("click", () => { $("#dropPop").hidden = true; });
$$(".drop-link").forEach((b) => b.addEventListener("click", () => {
  const mode = $('input[name="dropRemind"]:checked')?.value || "early";
  const kind = b.dataset.cal;
  if (kind === "google") window.open(googleCalUrl(mode), "_blank", "noopener");
  else {
    const blob = new Blob([buildICS(mode)], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "lessbusy-sale-drop.ics";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  $("#dropPop").hidden = true;
  toast(t("drop.calendarTitle"));
}));

// ---------- Moos chat ----------
function moosTool(name, arg) {
  if (name === "setMood") scene?.setMood(arg);
  if (name === "openBag") { closeMoos(); setTimeout(() => openBag(), 380); }
  if (name === "stepInside") { closeMoos(); setTimeout(() => stepInside(false), 380); }
  if (name === "openCollection") {
    scene?.setMood("happy");
    const handle = MOOS_COLLECTIONS.includes(arg) ? arg : detectCollection(arg);
    if (handle) {
      const name2 = CONFIG.collectionLabels[handle]?.[i18n.lang] || handle;
      state.moosMsgs.push({ role: "status", text: t("moos.opening", { name: name2.toLowerCase() }) });
      saveMoosHistory(); renderMoosMessages();
      setTimeout(() => openProduct(handle), 500);
    }
  }
}
function loadMoosHistory() {
  try { state.moosMsgs = JSON.parse(localStorage.getItem("wooz_moos_v2") || "[]"); } catch { state.moosMsgs = []; }
  if (!state.moosMsgs.length) state.moosMsgs = [{ role: "assistant", text: AUTO_GREETING }]; // automatic first message
  state.moosMsgs.forEach((m) => { m.text = (m.text || "").replace(/\bwooz\b/gi, "LessBusy"); }); // scrub any pre-rebrand stored lines
}
function saveMoosHistory() { try { localStorage.setItem("wooz_moos_v2", JSON.stringify(state.moosMsgs.slice(-40))); } catch {} }
function renderMoosMessages() {
  const wrap = $("#moosMessages");
  wrap.innerHTML = "";
  state.moosMsgs.forEach((m) => {
    const d = document.createElement("div");
    if (m.role === "status") { d.className = "moos-status-line"; d.innerHTML = `<span class="typing-dot"></span><em></em>`; d.querySelector("em").textContent = m.text; }
    else { d.className = "msg " + m.role; d.textContent = m.text; }
    wrap.appendChild(d);
  });
  wrap.scrollTop = wrap.scrollHeight;
}
function renderMoosStarters() {
  const wrap = $("#moosStarters");
  wrap.innerHTML = "";
  // Common messages stay available forever; after each reply Moos swaps in
  // contextual follow-ups ("answer anything" -> tap a follow-up, or type freely).
  const follow = state.moos?.followUps?.length ? state.moos.followUps : MOOS_QUICK_MESSAGES;
  const seen = new Set();
  follow.forEach((s) => {
    if (seen.has(s.text)) return; seen.add(s.text);
    const b = document.createElement("button");
    b.className = "starter"; b.type = "button"; b.textContent = s.label;
    b.addEventListener("click", () => sendMoos(s.text));
    wrap.appendChild(b);
  });
}
async function sendMoos(text) {
  if (!text.trim() || state.moosBusy) return;
  state.moosBusy = true;
  const sendBtn = $(".moos-send"); if (sendBtn) sendBtn.disabled = true;
  state.moosMsgs.push({ role: "user", text });
  renderMoosMessages();
  $("#moosInput").value = "";
  const typing = $("#moosTyping"), typingText = $("#moosTypingText"), status = $("#moosStatus");
  typingText.textContent = t(/price|sale|clothes|hoodie|polo|longsleeve|splatter|tote|under|₹/i.test(text) ? "moos.searching" : "moos.checking");
  typing.hidden = false; status.textContent = t("moos.statusTyping");
  scene?.setMood("think");

  let reply = null;
  if (CONFIG.moosEndpoint) {
    try {
      const res = await fetch(CONFIG.moosEndpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: i18n.lang, messages: state.moosMsgs.map((m, i) => ({ id: String(i), role: m.role, parts: [{ type: "text", text: m.text }] })) }),
      });
      if (!res.ok) throw new Error("moos http");
      const reader = res.body.getReader(); const dec = new TextDecoder(); let acc = "";
      for (;;) { const { done, value } = await reader.read(); if (done) break; acc += dec.decode(value, { stream: true }); }
      const parts = [...acc.matchAll(/"delta":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse('"' + m[1] + '"'));
      reply = parts.join("") || null;
      const toolMatch = acc.match(/"toolName":"(\w+)"/g);
      toolMatch?.forEach((tm) => { const n = tm.match(/"toolName":"(\w+)"/)[1]; if (n === "setMood") scene?.setMood("happy"); });
    } catch { reply = null; }
  }
  await new Promise((r) => setTimeout(r, 900 + Math.random() * 700));
  if (!reply) {
    if (!state.moos) state.moos = new LocalMoos({ t, lang: i18n.lang, catalogue: state.catalogue, onTool: moosTool, money: (v, c) => i18n.money(v, c), dropInfo: `The sale drop opens ${formatDropDate()}. Tap the drop board by the gate to add it to your calendar 📅 Meanwhile, the racks already glow with sale prices in ₹.` });
    state.moos.catalogue = state.catalogue; state.moos.lang = i18n.lang;
    reply = state.moos.reply(text);
  }
  typing.hidden = true; status.textContent = t("moos.statusOnline");
  if (sendBtn) sendBtn.disabled = false; state.moosBusy = false;
  state.moosMsgs.push({ role: "assistant", text: reply });
  saveMoosHistory();
  renderMoosMessages(); renderMoosStarters(); // fresh follow-up chips for the next tap
  $("#moosMessages").scrollTo({ top: 1e9, behavior: "smooth" });
}
function openMoos() {
  toggleClockPop(false);
  $("#dropPop").hidden = true;
  loadMoosHistory();
  renderMoosMessages(); renderMoosStarters();
  const p = $("#moosPanel");
  p.hidden = false;
  requestAnimationFrame(() => p.classList.add("open"));
  scene?.setMood("wave");
  scene?.setView("moos");
  setTimeout(() => $("#moosInput").focus({ preventScroll: true }), 350);
}
function closeMoos() {
  const p = $("#moosPanel");
  p.classList.remove("open");
  setTimeout(() => { p.hidden = true; }, 450);
  scene?.setMood("idle");
}
$("#moosBtn").addEventListener("click", openMoos);
$("#moosClose").addEventListener("click", closeMoos);
$("#moosForm").addEventListener("submit", (e) => { e.preventDefault(); sendMoos($("#moosInput").value); });

// ---------- Info / credits ----------
$("#infoBtn").addEventListener("click", () => { $("#credits").hidden = false; });

// ---------- Keyboard / Esc stack ----------
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#demoCheckout").hidden) { closeDemoCheckout(); return; }
  if (!$("#universePortal").hidden) { closeUniverse(); return; }
  if (!$("#credits").hidden) { handleTapReturn(); return; }
  if (!$("#dropPop").hidden) { $("#dropPop").hidden = true; return; }
  if (!$("#clockPop").hidden) { toggleClockPop(false); return; }
  if (!$("#moosPanel").hidden) { closeMoos(); return; }
  if (!$("#bagPanel").hidden) { hidePanel("#bagPanel"); return; }
  if (!$("#textPanel").hidden) { hidePanel("#textPanel"); return; }
  if (!$("#productPanel").hidden) { hidePanel("#productPanel"); if (state.productHandle) scene?.setGarmentColour(state.productHandle, null); scene?.setView("interior"); return; }
  if (scene?._bookOpen) { scene.closeBook(); scene.setView("table"); return; }
  if (!drawer.hidden) { setMenu(false); return; }
});

// ---------- Analytics (opt-in via CONFIG.analyticsId) ----------
let analyticsLoaded = false;
function loadAnalytics() {
  if (analyticsLoaded || !CONFIG.analyticsId) return;
  analyticsLoaded = true;
  const s = document.createElement("script");
  s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${CONFIG.analyticsId}`;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date()); window.gtag("config", CONFIG.analyticsId);
}

// ---------- Full preload: every product + every image, decoded, before the gate opens ----------
const preloadStats = { done: false, productsOk: 0, productsFailed: 0, imagesTotal: 0, imagesDone: 0, imagesFailed: 0, elapsedMs: 0 };
let preloadPromise = null, preloadProgressCb = null;
function preloadImage(url, priority = "high", timeoutMs = 20000) {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (ok) => { if (settled) return; settled = true; clearTimeout(timer); resolve(ok); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    img.decoding = "async";
    try { img.fetchPriority = priority; } catch {}
    img.onload = async () => { try { await img.decode(); } catch {} finish(true); };
    img.onerror = () => finish(false);
    img.src = url;
  });
}
async function preloadImageUrls(tasks, onProgress) {
  const total = tasks.length;
  let idx = 0, done = 0, failed = 0;
  const small = window.matchMedia("(max-width: 768px)").matches || navigator.saveData || (navigator.deviceMemory && navigator.deviceMemory <= 4);
  const workers = Math.max(1, Math.min(small ? 4 : 6, total || 1));
  async function worker() {
    while (idx < total) {
      const t = tasks[idx++];
      const ok = await preloadImage(t.url, t.priority);
      done++; if (!ok) failed++;
      preloadStats.imagesDone = done; preloadStats.imagesFailed = failed;
      if (total) onProgress?.(done / total);
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
}
function startPreload(onProgress) {
  if (onProgress) preloadProgressCb = onProgress;
  if (preloadPromise) return preloadPromise;
  preloadPromise = (async () => {
    const t0 = performance.now();
    const report = (p) => { try { preloadProgressCb?.(p); } catch {} };
    report(0.02);
    const handles = CONFIG.collections;
    const [products, descs] = await Promise.all([
      Promise.allSettled(handles.map((h) => shopify.getProduct(h))),
      Promise.allSettled(handles.map((h) => shopify.getDescription(h, i18n.lang))),
    ]);
    void descs;
    const mainByBase = new Map();
    const addImg = (u) => { if (!u) return; const base = u.split("?")[0]; if (!mainByBase.has(base)) mainByBase.set(base, u); };
    products.forEach((r, i) => {
      const h = handles[i];
      if (r.status !== "fulfilled") { preloadStats.productsFailed++; return; }
      preloadStats.productsOk++;
      const prod = r.value;
      const colours = prod.options.find((o) => o.name.toLowerCase() === "color")?.values || [];
      const sizes = prod.options.find((o) => o.name.toLowerCase() === "size")?.values || [];
      state.catalogue[h] = {
        title: prod.title, price: prod.priceRange.minVariantPrice.amount,
        was: prod.compareAtPriceRange?.minVariantPrice?.amount, currencyCode: prod.priceRange.minVariantPrice.currencyCode,
        colours, sizes,
      };
      (prod.images?.edges || []).forEach((e) => addImg(e.node.url));
      (prod.variants?.edges || []).forEach((e) => addImg(e.node.image?.url));
    });
    if (preloadStats.productsOk < handles.length) addImg("https://cdn.shopify.com/s/files/1/0586/5727/6113/products/IMG_7573.png?v=1632127704");
    try { refreshLabelTexts(); } catch {}
    report(0.18);
    const tasks = [];
    const seen = new Set();
    const push = (url, priority) => { if (url && !seen.has(url)) { seen.add(url); tasks.push({ url, priority }); } };
    push("assets/moos/avatar.webp", "high");
    for (const u of mainByBase.values()) push(shopifyImg(u, 1000), "high");
    push("assets/coverimage.png", "low");
    preloadStats.imagesTotal = tasks.length;
    await preloadImageUrls(tasks, (f) => report(0.18 + f * 0.8));
    try { await document.fonts.ready; } catch {}
    preloadStats.done = true;
    preloadStats.elapsedMs = Math.round(performance.now() - t0);
    report(1);
  })();
  return preloadPromise;
}

// ---------- Init ----------
async function initData() {
  // catalogue defaults (labels + Moos prices work even before/if API fails)
  for (const [h, fb] of Object.entries(FALLBACK)) state.catalogue[h] = { ...fb };
  try {
    state.cart = await shopify.initializeCart();
  } catch (e) { console.warn("[wooz-clone] cart init failed", e); state.cart = shopify.loadLocalCart(); }
  updateBagBadge();
  try {
    await startPreload();
    const sale = new Map();
    for (const h of CONFIG.collections) {
      const prod = shopify._productCache.get(h);
      const pct = prod ? Math.max(0, ...prod.variants.edges.map((e) => {
        const a = parseFloat(e.node.price.amount), n = parseFloat(e.node.compareAtPrice?.amount);
        return a > 0 && n > a ? Math.round((1 - a / n) * 100) : 0;
      })) : 0;
      if (pct > 0) sale.set(h, pct);
    }
    if (sale.size) { state.rackSale = sale; renderBanner(); }
    else { state.rackSale = await shopify.getRackSale(); if (state.rackSale.size) renderBanner(); }
  } catch {}
}
applyI18n();
buildLabels();
renderBanner();
updateClockUI();
initData();
bootScene();

window.__wooz = { scene: () => scene, mini: () => mini, openProduct, shopify, sendMoos, openUniverse, closeUniverse, moos: () => state.moos, state, t, preload: () => preloadStats, joy: () => ({ ...joyVecNow }), setTimeOfDay: (h) => scene?.applyTimeOfDay(h), stepInside: () => stepInside(false), openDropPop, openMoos, buildICS, googleCalUrl };
