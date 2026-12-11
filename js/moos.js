// Moos — LessBusy studio guide (fully local brain).
// Answers anything: greetings, clothes catalogue, ₹ prices/budgets, sizes, colours,
// gifts, how to walk/look around, how to buy (demo checkout), contact, the time,
// simple maths, random messages/jokes/tips — and a smart fallback that always
// responds relevantly to whatever was typed. Tool effects via callbacks:
// setMood, openCollection, openBag, stepInside.
export const MOOS_COLLECTIONS = ["splatter", "hoodie", "polo", "longsleeve", "totebag"];

export const AUTO_GREETING =
  "Hi! 👋 I'm Moos, your LessBusy guide.\n\n" +
  "Tap a common message below, or type anything and press Answer — ask me about clothes, ₹ prices, sizes, gifts, how to walk around, how to buy, the time, even maths. Try “Show me clothes under ₹5,000”, or just say “Random message.”";

const chip = (label, text) => ({ label, text: text || label });

export const MOOS_QUICK_MESSAGES = [
  chip("Hi, how are you?", "Hi, how are you?"),
  chip("👕 Show me clothes", "Show me the clothes"),
  chip("💸 Sale & prices", "What is on sale? Show me prices"),
  chip("🎲 Random message", "Random message."),
  chip("👋 Who are you?", "Who are you?"),
  chip("📏 Sizes & fit", "What are the sizes and fit like?"),
  chip("🛍️ How do I buy?", "How do I buy something?"),
  chip("🚶 How do I walk?", "How do I move and look around?"),
  chip("🎁 Gift ideas", "I need a gift idea"),
  chip("🧥 Hoodies", "Show me the hoodies"),
  chip("🕘 What's the time?", "What time is it?"),
  chip("❓ Help", "Help — what can you do?"),
];

const COLLECTION_WORDS = [
  [["hoodie", "hoodies", "sweatshirt", "sweatshirts", "hooded"], "hoodie"],
  [["polo", "polos"], "polo"],
  [["longsleeve", "longsleeves", "long sleeve", "long sleeves", "sweater", "sweaters"], "longsleeve"],
  [["splatter", "tee", "tees", "t shirt", "t shirts", "shirt", "shirts"], "splatter"],
  // NOTE: bare "bag" deliberately excluded — "open my bag" means the shopping bag, not the tote.
  [["tote", "totebag", "totebags", "tote bag", "tote bags", "canvas bag"], "totebag"],
];
const PLURAL = { hoodie: "hoodies", polo: "polos", longsleeve: "longsleeves", splatter: "splatter shirts", totebag: "tote bags" };
const SINGULAR = { hoodie: "hoodie", polo: "polo", longsleeve: "longsleeve", splatter: "splatter shirt", totebag: "tote bag" };

const norm = (s) => (s || "").toLowerCase().replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
const stripTrail = (s) => s.replace(/[?.!,;:\s]+$/, "");

export function detectCollection(text) {
  const t = " " + norm(text) + " ";
  for (const [words, handle] of COLLECTION_WORDS) if (words.some((w) => t.includes(w))) return handle;
  return null;
}

const stopWords = new Set(("a an the is are was were do does did can could will would should i you me my your it its this that what when where why how who whom which and or of for to in on at with about please tell give show get have has any some there here just simply really very much many more thing things stuff please thanks thank").split(" "));
const keyWordsOf = (s) => [...new Set(norm(s).split(/[^a-z₹0-9]+/).filter((w) => w.length > 2 && !stopWords.has(w)))];

export class LocalMoos {
  constructor({ t, lang, catalogue, onTool, money, dropInfo } = {}) {
    this.t = t || ((k) => k); this.lang = "en"; // English only
    this.catalogue = catalogue || {}; this.onTool = onTool || (() => {});
    this.moneyFn = money || null; this.dropInfo = dropInfo || "";
    this.turns = 0; this.randomIdx = 0; this.tipIdx = 0;
    this.lastHandle = null; this.pendingHandle = null; this.lastIntent = null;
    this.followUps = MOOS_QUICK_MESSAGES.slice(0, 8);
  }

  title(p) { return ((p && p.title) || "").replace(/\bwooz\b/gi, "LessBusy"); }
  inr(p) {
    const n = parseFloat(p?.price) || 0;
    const v = p?.currencyCode === "INR" ? n : n * 100; // site display rate: 1 EUR = ₹100
    if (this.moneyFn) { try { return this.moneyFn(v, "INR"); } catch { /* fall through */ } }
    return "₹" + Math.round(v).toLocaleString("en-IN");
  }
  inrOf(v, cur) { return this.inr({ price: v, currencyCode: cur }); }
  was(p) { return p?.was ? this.inrOf(p.was, p.currencyCode) : null; }
  pct(p) { const a = parseFloat(p?.price), b = parseFloat(p?.was); return a > 0 && b > a ? Math.round((1 - a / b) * 100) : 0; }
  entries() { return MOOS_COLLECTIONS.filter((h) => this.catalogue[h]).map((h) => [h, this.catalogue[h]]); }
  sizeRun(p) {
    const s = p?.sizes || [];
    if (!s.length) return "check the product panel";
    if (s.length === 1) return s[0];
    if (s.length >= 3 && s.every((x) => !String(x).includes(" "))) return `${s[0]}–${s[s.length - 1]}`;
    return s.join(", ");
  }
  productLine(h, p) {
    const off = this.pct(p) ? ` (was ${this.was(p)}, −${this.pct(p)}%)` : "";
    const cols = (p.colours || []).length ? ` · ${(p.colours || []).join(", ")}` : "";
    return `• ${this.title(p)} — ${this.inr(p)}${off}${cols} · Sizes: ${this.sizeRun(p)}`;
  }
  catalogueList(intro) {
    const lines = this.entries().map(([h, p]) => this.productLine(h, p));
    return `${intro}\n${lines.join("\n")}`;
  }
  cheapest() { return this.entries().slice().sort((a, b) => (parseFloat(a[1].price) || 0) - (parseFloat(b[1].price) || 0))[0]; }
  priciest() { return this.entries().slice().sort((a, b) => (parseFloat(b[1].price) || 0) - (parseFloat(a[1].price) || 0))[0]; }

  detectColour(n) {
    const all = new Map();
    for (const [, p] of this.entries()) for (const c of p.colours || []) {
      const key = norm(c).replace("grey", "gray");
      if (!all.has(key)) all.set(key, c);
    }
    const keys = [...all.keys()].sort((a, b) => b.length - a.length);
    const t = n.replace("grey", "gray");
    for (const k of keys) if (t.includes(k)) return all.get(k);
    for (const k of keys) { const first = k.split(" ")[0]; if (first.length > 3 && new RegExp(`\\b${first}\\b`).test(t)) return all.get(k); }
    return null;
  }

  randomMessage() {
    const pool = [];
    for (const [h, p] of this.entries()) pool.push(`${this.title(p)} — ${this.inr(p)}${this.pct(p) ? ` (was ${this.was(p)}, −${this.pct(p)}%)` : ""}. Say “show me the ${PLURAL[h]}” and I'll pull it up for you.`);
    pool.push("Studio tip: tap the clock and hold it to fast-forward a whole day in the garden 🌞");
    pool.push("Studio tip: inside the room, the left circle (or WASD) moves you — swipe the right side to look around 🚶");
    pool.push("Studio tip: tap a glowing rack to see colours, sizes and ₹ prices, then “Add to bag” 🛍️");
    pool.push("Why did the hoodie go to therapy? Too many heavy hang-ups. 🧥 …I'll be here all day.");
    pool.push("LessBusy — Less Busy Work. More Business. (And less busy dressing badly.)");
    pool.push("Random fact: the whole studio is one 3D garden you can walk into — try “How do I walk?”");
    const msg = pool[this.randomIdx++ % pool.length];
    return `🎲 Random message, coming up:\n${msg}`;
  }

  tip() {
    const tips = [
      "try the clock: tap it to change the garden's time of day, hold it to fast-forward.",
      "the left circle or WASD walks you around — swipe the right side to look up at the skylights.",
      "every rack glows when you can tap it — hoodies, polos, longsleeves, splatter shirts and the tote bag.",
      "prices are shown in ₹; the sale drop board by the gate counts down to the next drop.",
      "Moos rule: when in doubt, the Smiling Hoodie fixes almost everything. 🧥",
    ];
    return tips[this.tipIdx++ % tips.length];
  }

  reply(rawText) {
    const text = (rawText || "").trim();
    const lower = text.toLowerCase();
    const n = norm(text);
    const bare = stripTrail(n);
    this.turns++;
    const tool = (name, arg) => this.onTool(name, arg);
    const done = (intent, out, follow) => {
      this.lastIntent = intent;
      this.followUps = follow && follow.length ? follow : MOOS_QUICK_MESSAGES.slice(0, 6);
      return out;
    };
    const handle = detectCollection(text);
    const followClothes = [chip("🧥 Hoodies", "Show me the hoodies"), chip("👕 Polos", "Show me the polos"), chip("💸 Prices", "What is on sale?"), chip("📏 Sizes", "What are the sizes?"), chip("🎲 Random", "Random message.")];

    try {
      // --- Simple maths: "12 + 8", "50 * 3", "100/4" ---
      const exprRaw = text.replace(/(\d)\s*x\s*(\d)/gi, "$1*$2").replace(/[×]/g, "*").replace(/÷/g, "/");
      if (/^[\d\s+\-*/().%]+$/.test(exprRaw) && /\d/.test(exprRaw) && /[+\-*/]/.test(exprRaw)) {
        const val = Function('"use strict"; return (' + exprRaw + ")")();
        if (typeof val === "number" && Number.isFinite(val)) {
          const fmt = Math.round(val * 100) / 100;
          return done("maths", `🧮 ${text} = ${fmt}`, [chip("🎲 Random", "Random message."), chip("👕 Show me clothes", "Show me the clothes")]);
        }
      }

      // --- Time / date ---
      if (/\bwhat time|current time|time is it|time now\b/.test(n) || bare === "time") {
        const now = new Date();
        const s = now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
        return done("time", `🕘 It's ${s} right now. The little garden clock in the studio follows your day — tap it to change the light, hold it to fast-forward.`, [chip("🌞 Studio time", "How does the studio clock work?"), chip("🎲 Random", "Random message.")]);
      }
      if (/what day|today'?s date|date today|what is the date/.test(n)) {
        const s = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
        return done("date", `📅 Today is ${s}.`, [chip("🕘 Time", "What time is it?"), chip("🎲 Random", "Random message.")]);
      }

      // --- Yes / no to a pending offer ("Shall I pull it up?") ---
      if (/^(yes|yeah|yep|sure|ok|okay|please|go ahead|of course)$/.test(bare) || bare === "show it" || bare === "show me it" || bare === "open it") {
        if (this.pendingHandle && this.catalogue[this.pendingHandle]) {
          const h = this.pendingHandle; this.pendingHandle = null;
          tool("setMood", "happy"); tool("openCollection", h);
          return done("open-yes", `Of course! Opening the ${SINGULAR[h]} for you now — the product panel has colours, sizes and the ₹ price.`, followClothes);
        }
        return done("ack", `Perfect 👍 What shall we do — clothes, prices, a gift idea, or a random message?`, MOOS_QUICK_MESSAGES.slice(0, 6));
      }
      if (/^(no|nope|not now|nah)$/.test(bare)) {
        this.pendingHandle = null;
        return done("ack-no", `No worries at all 🌿 The ${PLURAL.hoodie}, polos, longsleeves, splatter shirts and tote bag are all glowing on their racks whenever you're ready.`, followClothes);
      }

      // --- "Hi, how are you?" (exact common message) ---
      if (/how are you|how'?s it going|how do you feel|how is it going/.test(n)) {
        tool("setMood", "wave");
        return done("how-are-you",
          "I'm doing great, thanks for asking! 🌿 Happy, well-watered, and surrounded by lovely clothes. How are you? Want me to show you the studio — clothes, sale prices, or something random?",
          [chip("👕 Show me clothes", "Show me the clothes"), chip("💸 Sale & prices", "What is on sale?"), chip("🎲 Random message", "Random message."), chip("👋 Who are you?", "Who are you?")]);
      }

      // --- Greetings ---
      if (/\b(hi|hello|hey|hola|namaste|good (morning|afternoon|evening))\b/.test(n)) {
        tool("setMood", "wave");
        return done("greeting",
          this.turns > 1
            ? "Hey again! 👋 Lovely to see you back in the garden. Shall we look at clothes, sale prices, or shall I surprise you with a random message?"
            : "Hi there! 👋 I'm Moos, your LessBusy guide. Fancy a wander? I can show you the clothes, the sale prices in ₹, sizes — or throw you a random message.",
          [chip("👕 Show me clothes", "Show me the clothes"), chip("💸 Sale & prices", "What is on sale?"), chip("🎲 Random message", "Random message."), chip("🚶 How do I walk?", "How do I move and look around?")]);
      }

      // --- Random message / surprise ---
      if (/\brandom\b/.test(n) || /surprise me/.test(n) || bare === "anything" || /^pick (one|something|anything) for me$/.test(bare)) {
        tool("setMood", "happy");
        return done("random", this.randomMessage(), [chip("🎲 Another random", "Random message."), chip("👕 Show me clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?")]);
      }

      // --- Shopping bag (before collection-open: bare "bag" means the bag) ---
      if (/(open|show|see|view).*(my bag|the bag|bag panel|shopping bag)|my bag|shopping bag|bag panel/.test(n) && !/\btote/.test(n)) {
        tool("setMood", "happy"); tool("openBag");
        return done("open-bag", "Opening your bag now 🛍️ You can change quantities or remove items there — checkout is a demo, so no payment is taken.", [chip("🛍️ How do I buy?", "How do I buy something?"), chip("👕 Show me clothes", "Show me the clothes")]);
      }

      // --- Stepping inside (command form) ---
      if (/^(take me inside|step inside|go inside|enter the (room|studio|glasshouse)|let me in)$/.test(bare)) {
        tool("setMood", "happy"); tool("stepInside");
        return done("step-inside", "Stepping inside now 🌿 Left circle or WASD to walk, swipe the right side to look around. Tap anything that glows!", [chip("🚶 Controls", "How do I move and look around?"), chip("👕 Clothes", "Show me the clothes")]);
      }

      // --- Specific collection: show/open me the X ---
      if (handle && /(show|see|look|view|open|bring|pull up|take me to|find)/.test(n)) {
        const p = this.catalogue[handle]; this.lastHandle = handle; this.pendingHandle = handle;
        tool("setMood", "happy"); tool("openCollection", handle);
        if (!p) return done("open", `The ${PLURAL[handle]} rack is open in the studio now — take a look at the product panel!`, followClothes);
        return done("open",
          `The ${PLURAL[handle]} rack is open now ✨\n${this.productLine(handle, p)}\nPick a colour and size in the panel — or ask me anything about it.`,
          [chip("💸 Price", `How much is the ${SINGULAR[handle]}?`), chip("📏 Sizes", `What sizes does the ${SINGULAR[handle]} come in?`), chip("🎨 Colours", `What colours is the ${SINGULAR[handle]} in?`), chip("👕 All clothes", "Show me the clothes")]);
      }

      // --- Budget: "under ₹5,000", "below 5000", "within 3000" ---
      const budgetMatch = n.replace(/,/g, "").match(/(?:under|below|within|less than|up to|max(?:imum)?)[^\d₹]*₹?\s*(\d+)/) || n.replace(/,/g, "").match(/₹\s*(\d+)/);
      if (budgetMatch && /(clothes|hoodie|polo|longsleeve|long sleeve|splatter|tote|tee|shirt|under|below|within|budget|cheap)/.test(n)) {
        const amt = parseInt(budgetMatch[1], 10);
        let list = this.entries().filter(([h, p]) => (!handle || h === handle) && (parseFloat(p.price) || 0) * (p.currencyCode === "INR" ? 1 : 100) <= amt);
        if (!list.length) {
          const c = this.cheapest();
          return done("budget", amt > 0
            ? `Nothing in the studio is at or under ₹${amt.toLocaleString("en-IN")} just yet — the most affordable piece is the ${this.title(c[1])} at ${this.inr(c[1])}${this.pct(c[1]) ? ` (was ${this.was(c[1])})` : ""}. Say “show me the ${PLURAL[c[0]]}” and I'll open it.`
            : `Tell me a budget like “under ₹5,000” and I'll filter the clothes for you.`, followClothes);
        }
        return done("budget",
          `👕 Clothes at or under ₹${amt.toLocaleString("en-IN")}:\n${list.map(([h, p]) => this.productLine(h, p)).join("\n")}\nWant me to open one? Just say “show me the ${PLURAL[list[0][0]]}”.`,
          [chip("💸 All sale prices", "What is on sale?"), chip("🎁 Gift ideas", "I need a gift idea"), chip("🎲 Random", "Random message.")]);
      }

      // --- Colours ---
      const colour = this.detectColour(n);
      if (colour && (/colours?|colors?/.test(n) || /(in|have|got|available)/.test(n) || handle)) {
        const key = norm(colour).replace("grey", "gray");
        if (handle && this.catalogue[handle]) {
          const p = this.catalogue[handle];
          const has = (p.colours || []).some((c) => norm(c).replace("grey", "gray") === key);
          return done("colour",
            has
              ? `Yes! The ${this.title(p)} comes in ${colour} 🎨 Full colour list: ${(p.colours || []).join(", ")}.`
              : `The ${this.title(p)} isn't in ${colour}, sorry — its colours are ${(p.colours || []).join(", ")}.`,
            [chip(`Show ${SINGULAR[handle]}`, `Show me the ${PLURAL[handle]}`), chip("👕 All clothes", "Show me the clothes")]);
        }
        const hits = this.entries().filter(([, p]) => (p.colours || []).some((c) => norm(c).replace("grey", "gray") === key));
        if (hits.length) {
          return done("colour",
            `🎨 In ${colour} right now:\n${hits.map(([h, p]) => this.productLine(h, p)).join("\n")}`,
            [chip("👕 All clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?")]);
        }
        return done("colour", `No piece in ${colour} on the racks at the moment — the colours in the studio are: ${[...new Set(this.entries().flatMap(([, p]) => p.colours || []))].join(", ")}.`, [chip("👕 Show clothes", "Show me the clothes")]);
      }
      if (/colours?|colors?/.test(n)) {
        if (handle && this.catalogue[handle]) {
          const p = this.catalogue[handle];
          return done("colour", `The ${this.title(p)} comes in: ${(p.colours || []).join(", ") || "see the product panel"} 🎨`, [chip(`Show it`, `Show me the ${PLURAL[handle]}`), chip("📏 Sizes", `What sizes does the ${SINGULAR[handle]} come in?`)]);
        }
        return done("colour", `Colours in the studio right now: ${[...new Set(this.entries().flatMap(([, p]) => p.colours || []))].join(", ")}. Ask me “what's in black?” or “show me the hoodies”.`, [chip("👕 Show clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?")]);
      }

      // --- Prices / sale ---
      if (/price|prices|cost|how much|sale|discount|offer|cheapest|most expensive|priciest/.test(n)) {
        tool("setMood", "happy");
        if (/cheapest|lowest/.test(n) && !handle) {
          const [h, p] = this.cheapest();
          this.pendingHandle = h;
          return done("price", `The most affordable piece is the ${this.title(p)} at ${this.inr(p)}${this.pct(p) ? ` (was ${this.was(p)}, −${this.pct(p)}%)` : ""} 💸 Shall I pull it up for you?`, [chip("Yes, show it", "Yes"), chip("💸 All prices", "What is on sale?")]);
        }
        if (/most expensive|priciest|highest/.test(n) && !handle) {
          const [h, p] = this.priciest();
          this.pendingHandle = h;
          return done("price", `The priciest piece is the ${this.title(p)} at ${this.inr(p)}${this.pct(p) ? ` (was ${this.was(p)}, −${this.pct(p)}%)` : ""} ✨ Shall I pull it up for you?`, [chip("Yes, show it", "Yes"), chip("💸 All prices", "What is on sale?")]);
        }
        if (handle && this.catalogue[handle]) {
          const p = this.catalogue[handle]; this.lastHandle = handle; this.pendingHandle = handle;
          return done("price",
            `The ${this.title(p)} is ${this.inr(p)}${this.pct(p) ? ` (was ${this.was(p)}, −${this.pct(p)}% off)` : ""} 💸 Shall I pull it up for you?`,
            [chip("Yes, show it", "Yes"), chip(`Show the ${PLURAL[handle]}`, `Show me the ${PLURAL[handle]}`), chip("📏 Sizes", `What sizes does the ${SINGULAR[handle]} come in?`)]);
        }
        return done("price",
          this.catalogueList("💸 Sale prices (in ₹):") + `\nWhich one catches your eye? Say “show me the hoodies” and I'll open it.`,
          followClothes);
      }

      // --- Clothes in general ---
      if (/(clothes|clothing|outfits?|fashion|apparel|garments?|dress up|what do you (sell|have)|show me (the )?(clothes|collection|everything|all of it)|browse|products?|your (range|collection))/.test(n)) {
        tool("setMood", "happy");
        return done("clothes",
          this.catalogueList("👕 Here's the LessBusy clothes rack — everything in the studio:\n") +
          `\nTell me a type — hoodie, polo, longsleeve, splatter tee or tote bag — or a budget like “under ₹5,000”, and I'll open the perfect one.`,
          followClothes);
      }

      // --- Recommendations / gifts / mood ---
      if (/gift|present|birthday|for my|for (him|her|them|a friend)|surprise (him|her)/.test(n)) {
        const c = this.cheapest(); const h = this.priciest();
        return done("gift",
          `🎁 Gift ideas from the racks:\n• Crowd-pleaser: the ${this.title(this.catalogue.hoodie) || "Smiling Hoodie"} — ${this.catalogue.hoodie ? this.inr(this.catalogue.hoodie) : ""}, our happy classic.\n• Budget-friendly: the ${this.title(c[1])} at ${this.inr(c[1])}.\n• Statement piece: the ${this.title(h[1])} at ${this.inr(h[1])}.\nTell me who it's for and your budget, and I'll pick one — or say “show me the hoodies” to open the classic.`,
          [chip("🧥 Hoodies", "Show me the hoodies"), chip("💸 Under ₹5,000", "Show me clothes under ₹5,000"), chip("👕 All clothes", "Show me the clothes")]);
      }
      if (/suit me|recommend|advice|advies|what should i|look good|match me|pick for me|choose for me|suggest/.test(n)) {
        tool("setMood", "think");
        return done("recommend",
          `Everything here is oversized and soft — made for a happy mood 🌿 For a relaxed fit take your usual size (or one up if you like it roomy). My can't-miss picks: the Smiling Hoodie (the classic) and the Splatter Tee (where it all began). Shall I pull one up?`,
          [chip("🧥 Hoodies", "Show me the hoodies"), chip("👕 Splatter tees", "Show me the splatter shirts"), chip("📏 Size advice", "What are the sizes and fit like?")]);
      }
      if (/(sad|tired|down|cold|winter|chilly|freezing)/.test(n)) {
        return done("mood", `Cosy mode: on 🧥 The Smiling Hoodie (or a longsleeve) is your warm hug — soft, oversized, and guaranteed to lift the mood. Say “show me the hoodies” and I'll open it.`, [chip("🧥 Hoodies", "Show me the hoodies"), chip("👕 Longsleeves", "Show me the longsleeves")]);
      }
      if (/(summer|hot|sunny|warm|beach|holiday)/.test(n)) {
        return done("mood", `Sunshine picks ☀️ The Splatter Tee or an Everyday Polo — light, breezy and happy. Say “show me the splatter shirts” or “show me the polos”.`, [chip("👕 Splatter", "Show me the splatter shirts"), chip("👕 Polos", "Show me the polos")]);
      }
      if (/(office|work|formal|smart|interview)/.test(n)) {
        return done("mood", `Smart-casual hero: the Everyday Polo 👔 Clean lines, plenty of colours. Say “show me the polos” and I'll open it.`, [chip("👕 Polos", "Show me the polos"), chip("🎨 Colours", "What colours are there?")]);
      }

      // --- Sizes / fit ---
      if (/size|sizes|fit|oversized|too (small|big|large)|which size/.test(n)) {
        if (handle && this.catalogue[handle]) {
          const p = this.catalogue[handle];
          return done("sizes",
            `📏 The ${this.title(p)} comes in ${this.sizeRun(p)} (sizes: ${(p.sizes || []).join(", ")}). Nearly everything runs oversized — between two sizes, take the bigger one for that roomy, relaxed look. The panel shows what's still in stock.`,
            [chip(`Show the ${PLURAL[handle]}`, `Show me the ${PLURAL[handle]}`), chip("👕 All clothes", "Show me the clothes")]);
        }
        return done("sizes",
          `📏 Sizes & fit: clothes run S–XL and everything is oversized and soft — made for a happy mood. Between two sizes? Take the bigger one if you like it roomy. The tote bag is One Size. Each product panel shows live sizes. Want me to open something? Try “show me the hoodies”.`,
          [chip("🧥 Hoodies", "Show me the hoodies"), chip("👕 All clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?")]);
      }

      // --- Materials / care ---
      if (/material|fabric|cotton|made of|wash|care|clean|quality|organic/.test(n)) {
        return done("care", `Every LessBusy piece is made with care, close to home, so it doesn't have to travel far — soft cotton wherever we can, with a happy message built in 🌿 Each product panel has its own details. Want to see the clothes?`, [chip("👕 Show clothes", "Show me the clothes"), chip("🧥 Hoodies", "Show me the hoodies")]);
      }

      // --- How to buy / checkout / payment / shipping / orders ---
      if (/where'?s my order|order status|track(er|ing)?|deliver(ed|y status)/.test(n)) {
        return done("order", `This is a demo shop, so orders don't leave the site and there's no tracking — your demo order number was shown right after checkout, and the bag is cleared once you place it. Want to practise? Add something to the bag and try “Checkout · Demo”.`, [chip("🛍️ How do I buy?", "How do I buy something?"), chip("👕 Clothes", "Show me the clothes")]);
      }
      if (/ship|delivery|deliver|return|refund|exchange/.test(n)) {
        return done("shipping", `Quick heads-up: this is a demo checkout — no payment is taken and nothing is shipped, it just shows you exactly how buying works 🛍️ Prices are shown in ₹. Add a piece to your bag and press “Checkout · Demo” to try the whole flow.`, [chip("🛍️ How do I buy?", "How do I buy something?"), chip("💸 Prices", "What is on sale?")]);
      }
      if (/how do i (buy|order|checkout|pay|purchase)|checkout|buy something|place an order|payment|pay in|rupees?|\brupee\b/.test(n) || (/\b(buy|order|pay|purchase)\b/.test(n) && !handle)) {
        tool("setMood", "happy");
        return done("buy",
          `Buying takes 4 taps 🛍️\n1. Tap a glowing rack (or ask me: “show me the hoodies”)\n2. Pick a colour and size\n3. Press “Add to bag”\n4. Open your bag → “Checkout · Demo”\nPrices are in ₹ and the demo takes no payment — it's a practise run. Shall we start with the clothes?`,
          [chip("👕 Show me clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?"), chip("🎁 Gift ideas", "I need a gift idea")]);
      }

      // --- Walking / looking around / controls / studio clock ---
      if (/walk|move|look around|explore|control|wasd|joystick|swipe|navigate|step inside|go inside|enter|how do i (get in|move|look)/.test(n)) {
        return done("walk",
          `Getting around 🚶\n• Tap “Step inside” (or the 3D view) to enter the room\n• Left circle on screen — or WASD / arrow keys — to walk\n• Swipe/drag the right side to look around (Q/E also turn)\n• The round button resets your view\nTap anything that glows to explore it. Want the clothes first?`,
          [chip("👕 Show me clothes", "Show me the clothes"), chip("🕘 Studio clock", "How does the studio clock work?"), chip("🎲 Random tip", "Random message.")]);
      }
      if (/studio clock|clock|time of day|night|daytime|sun|fast.?forward|garden time/.test(n)) {
        return done("clock", `The garden clock 🕘 Tap the clock to change the time of day, drag the sun, or hold the clock to fast-forward a whole day. The studio light follows your real local time by default.`, [chip("🕘 Real time", "What time is it?"), chip("🚶 How to walk", "How do I move and look around?")]);
      }
      if (/drop|sale drop|when does|countdown|launch/.test(n)) {
        return done("drop", this.dropInfo || `The drop board by the garden gate counts down to the next sale drop — tap it to add the date to your calendar 📅 Meanwhile, the racks are already glowing with sale prices in ₹.`, [chip("💸 Sale prices", "What is on sale?"), chip("👕 Clothes", "Show me the clothes")]);
      }

      // --- About LessBusy / platform ---
      if (/(what is lessbusy|about lessbusy|lessbusy does|the platform|business management|what does lessbusy)/.test(n)) {
        return done("about", `LessBusy is an intelligent, all-in-one business management platform — CRM, inventory, sales, billing, customer communication, automation and AI assistance in one workspace, built for fashion brands, clothing stores, retailers and e-commerce businesses 💼\nLessBusy — Less Busy Work. More Business.\nWant the fashion side? Ask me about the clothes!`, [chip("👕 Show me clothes", "Show me the clothes"), chip("👋 Who made it?", "Who created LessBusy?")]);
      }

      // --- Who made it / contact ---
      if (/who (made|created|built|designed|runs)|creator|owner|founder|lokesh|contact|email|phone|github|instagram|whatsapp|human|real person|support/.test(n)) {
        tool("setMood", "wave");
        return done("contact",
          `LessBusy was created, designed and built by Lokesh & Riyaz 🧑‍💻\n• Email: mr.mlokesh7@gmail.com\n• GitHub: github.com/lokesh12dev\nI'm Moos, the built-in studio guide — for anything beyond the studio, Lokesh at that email is your human.`,
          [chip("👕 Show me clothes", "Show me the clothes"), chip("👋 Who are you?", "Who are you?")]);
      }

      // --- Who are you / favourite ---
      if (/who are you|your name|are you (a )?(robot|ai|bot|human|real)|what are you/.test(n)) {
        tool("setMood", "wave");
        return done("who", `I'm Moos 🌿 — your LessBusy studio guide. I live between the clothing racks, love showing you around, and I can answer questions about clothes, ₹ prices, sizes, colours, gifts, walking around and demo checkout. Try me: “Show me clothes under ₹5,000”.`, [chip("👕 Clothes", "Show me the clothes"), chip("🎲 Random", "Random message."), chip("❓ Help", "Help — what can you do?")]);
      }
      if (/favourite|favorite|your (favourite|favorite|color|colour|food|piece)/.test(n)) {
        tool("setMood", "happy");
        return done("favourite", `Easy: the Smiling Hoodie in Sage Green 🧥🌿 It started the whole happy-garden idea. But honestly? I love them all — ask me “show me the hoodies” and judge for yourself.`, [chip("🧥 Hoodies", "Show me the hoodies"), chip("🎲 Random", "Random message.")]);
      }

      // --- Help / capabilities ---
      if (/help|what can you do|options|menu|commands|topics/.test(n)) {
        return done("help",
          `Here's what I can do ❓\n👕 Clothes — “Show me the clothes”, “show me the hoodies”, “clothes under ₹5,000”\n💸 Prices & sale — “What is on sale?”, “How much is the polo?”\n📏 Sizes & colours — “What sizes?”, “What's in black?”\n🎁 Gifts & picks — “I need a gift idea”, “What suits me?”\n🚶 Walking — “How do I move?” · 🛍️ Buying — “How do I buy?”\n🕘 “What time is it?” · 🧮 maths like “12 + 8” · 🎲 “Random message.”\nOr tap any common message below — I answer instantly.`,
          MOOS_QUICK_MESSAGES.slice(0, 8));
      }

      // --- Thanks / bye / compliments / acks ---
      if (/thank|bedankt|thanks|thx/.test(n)) {
        tool("setMood", "happy");
        return done("thanks", `You're welcome! 😊 Anything else — clothes, prices, a gift, or a random message?`, [chip("👕 Clothes", "Show me the clothes"), chip("🎲 Random", "Random message.")]);
      }
      if (/bye|goodbye|see you|gotta go/.test(n)) {
        tool("setMood", "wave");
        return done("bye", `Bye for now! 👋 LessBusy — Less Busy Work. More Business. I'll keep the garden warm for you 🌿`, [chip("👕 One more look", "Show me the clothes"), chip("🎲 Random", "Random message.")]);
      }
      if (/^(great|nice|awesome|cool|perfect|lovely|amazing|wow|love it|ok|okay|got it|understood)\b/.test(bare)) {
        tool("setMood", "happy");
        return done("ack2", `Glad you like it! 😊 Shall we keep going — clothes, sale prices, or a random message?`, [chip("👕 Clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?"), chip("🎲 Random", "Random message.")]);
      }

      // --- A collection mentioned without a verb: open it with details ---
      if (handle && this.catalogue[handle]) {
        const p = this.catalogue[handle]; this.lastHandle = handle; this.pendingHandle = handle;
        tool("setMood", "happy"); tool("openCollection", handle);
        return done("mention",
          `Ah, the ${SINGULAR[handle]} ✨\n${this.productLine(handle, p)}\nI've opened it for you — pick a colour and size, or ask me about its price, sizes or colours.`,
          [chip("💸 Price", `How much is the ${SINGULAR[handle]}?`), chip("📏 Sizes", `What sizes does the ${SINGULAR[handle]} come in?`), chip("👕 All clothes", "Show me the clothes")]);
      }

      // --- Where / when questions the studio can't fully answer ---
      if (/^where\b/.test(bare) || /where (are|is) (you|it|the shop|the studio|lessbusy)/.test(n)) {
        return done("where", `Right here — in your browser! 🌐 The LessBusy studio is a virtual 3D glasshouse you walk into, not a physical street address. Questions for a human? Email Lokesh at mr.mlokesh7@gmail.com. Want a tour? Try “Show me the clothes”.`, [chip("👕 Clothes", "Show me the clothes"), chip("🚶 How to walk", "How do I move and look around?")]);
      }
      if (/^when\b/.test(bare) && !/time|date|day/.test(n)) {
        return done("when", this.dropInfo || `Soon! ⏰ The drop board by the garden gate counts down to the next sale drop — tap it to add it to your calendar. Meanwhile the racks already glow with sale prices in ₹.`, [chip("💸 Prices", "What is on sale?"), chip("👕 Clothes", "Show me the clothes")]);
      }

      // --- Fallback: answer ANYTHING relevantly, never a dead end ---
      const keys = keyWordsOf(text);
      const topic = keys.length ? `“${keys.slice(0, 4).join(" ")}”` : "that";
      tool("setMood", "think");
      return done("fallback",
        `Good one — about ${topic}, here's my straight answer: I'm Moos, the LessBusy studio guide, so my superpowers are the clothes, ₹ prices & budgets, sizes, colours, gifts, walking around the room, and the demo checkout. I can also do maths (“12 + 8”), tell the time, or throw you a random message 🎲\n\nStudio tip: ${this.tip()}\n\nTry one of these — or ask me again with a word like hoodie, price, size, gift, walk or buy.`,
        [chip("👕 Show me clothes", "Show me the clothes"), chip("💸 Prices", "What is on sale?"), chip("🎲 Random message", "Random message."), chip("❓ Help", "Help — what can you do?")]);
    } catch (err) {
      // Never fail silently: any unexpected input still gets a useful answer.
      return done("fallback-safe",
        `Got it! 🌿 I'm Moos — ask me about the clothes, ₹ sale prices, sizes, colours, gifts, how to walk around, how to buy (demo checkout), the time, or say “Random message.” and I'll surprise you.`,
        MOOS_QUICK_MESSAGES.slice(0, 6));
    }
  }
}
