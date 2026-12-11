// Public storefront config — identical values to those served by wooz.store.
// The Storefront access token is a *public* browser token (designed to ship in client JS).
export const CONFIG = {
  shopifyDomain: "wooz-206.myshopify.com",
  shopifyApiVersion: "2026-10",
  shopifyStorefrontToken: "b597a452a65e8366a41da7f0beeea08c",
  // Sale-drop target: Sunday 25 October, 15:00 Amsterdam (Europe/Amsterdam).
  dropDateLocal: "2026-10-25T15:00:00",
  dropTimeZone: "Europe/Amsterdam",
  // Original wires Moos to POST /api/moos (server-side Anthropic). This static clone
  // ships a local rule-based Moos (js/moos.js); set this to enable a same-origin endpoint.
  moosEndpoint: "",
  // Original loads GA4 G-TDKEGF7JZ2. Left empty here so a clone never sends traffic
  // to the original property; paste your own measurement id to enable.
  analyticsId: "",
  collections: ["splatter", "hoodie", "polo", "longsleeve", "totebag"],
  collectionLabels: {
    splatter: { en: "Splatter", nl: "Splatter" },
    hoodie: { en: "Hoodies", nl: "Hoodies" },
    polo: { en: "Polos", nl: "Polo's" },
    longsleeve: { en: "Longsleeves", nl: "Longsleeves" },
    totebag: { en: "Totebag", nl: "Totebag" },
  },
  // Garment node prefixes inside studio.glb -> Shopify handle + colour-name mapping
  garmentMap: [
    { prefix: "Splatter_", handle: "splatter", colours: { Blue: "Sky Blue", Green: "Foam Green", White: "White" } },
    { prefix: "Hoodie_", handle: "hoodie", colours: { LightGreen: "Sage Green", DarkGrey: "Dark grey/Taupe", LightGrey: "Light Grey", Black: "Black" } },
    { prefix: "Polo2_", handle: "polo", colours: { Black: "Black", White: "White", Blue: "Navy", Green: "Green", Grey: "Light Grey Melange", LightBlue: "Ice Blue" } },
    { prefix: "Longsleeve_", handle: "longsleeve", colours: { Black: "Black", Brown: "Brown", Blue: "Blue", White: "White", Green: "Green" } },
  ],
  // Colour swatch hexes (recovered from the original product panel)
  colourHex: {
    Black: "#23211f", Brown: "#6b4a35", "Dark grey/Taupe": "#5f5a55", "Light Grey": "#cfd1d3",
    "Light Grey Melange": "#9aa3ad", "Sage Green": "#b9bd8c", "Foam Green": "#bdcfbd",
    Navy: "#1e2f5c", Blue: "#2f56b0", White: "#fbfbf8", "Sky Blue": "#68b0c6", "Ice Blue": "#a9c8ea",
    Beige: "#e8dcc3", Green: "#3d7a4e",
  },
};
export const COLOUR_HEX_FALLBACK = ["#68b0c6", "#bdcfbd", "#fbfbf8", "#23211f", "#1e2f5c", "#3d7a4e", "#cfd1d3", "#a9c8ea"];
