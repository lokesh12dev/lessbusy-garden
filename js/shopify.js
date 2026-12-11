// Shopify Storefront API layer — same GraphQL operations as wooz.store
// (CreateCart / GetCart / AddToCart / UpdateLineQty / RemoveLine / GetProductByHandle / RackSale).
import { CONFIG } from "./config.js";

const CART_KEY = "shopify_cart";
const CART_FIELDS = `
  id
  lines(first: 100) { edges { node {
    id quantity
    merchandise { ... on ProductVariant {
      id title selectedOptions { name value }
      price { amount currencyCode } compareAtPrice { amount currencyCode }
      image { url altText } product { title handle featuredImage { url } }
    } }
  } } }`;

export class ShopifyClient {
  constructor() {
    this.endpoint = `https://${CONFIG.shopifyDomain}/api/${CONFIG.shopifyApiVersion}/graphql.json`;
    this._productCache = new Map();
    this._descCache = new Map();
  }
  async request(query, variables) {
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Storefront-Access-Token": CONFIG.shopifyStorefrontToken,
      },
      body: JSON.stringify({ query, variables }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.errors) {
      const msg = json.errors?.[0]?.message || `HTTP ${res.status}`;
      const err = new Error(msg); err.graphql = json.errors; throw err;
    }
    return { data: json.data };
  }

  loadLocalCart() {
    try { return JSON.parse(localStorage.getItem(CART_KEY)); } catch { return null; }
  }
  saveLocalCart(cart) {
    if (cart) localStorage.setItem(CART_KEY, JSON.stringify(cart));
    else localStorage.removeItem(CART_KEY);
  }

  async initializeCart() {
    const local = this.loadLocalCart();
    if (local?.id) {
      try {
        const { data } = await this.request(`query GetCart($cartId: ID!) { cart(id: $cartId) { ${CART_FIELDS} } }`, { cartId: local.id });
        if (data.cart) { this.saveLocalCart(data.cart); return data.cart; }
      } catch { this.saveLocalCart(null); }
    }
    const { data } = await this.request(`mutation CreateCart { cartCreate { cart { ${CART_FIELDS} } } }`);
    const cart = data.cartCreate.cart;
    this.saveLocalCart(cart);
    return cart;
  }

  async addToCart(variantId, cart) {
    if (!cart?.id) cart = await this.initializeCart();
    try {
      const { data } = await this.request(
        `mutation AddToCart($cartId: ID!, $lines: [CartLineInput!]!) { cartLinesAdd(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } } }`,
        { cartId: cart.id, lines: [{ merchandiseId: variantId, quantity: 1 }] });
      this.saveLocalCart(data.cartLinesAdd.cart);
      return data.cartLinesAdd.cart;
    } catch (e) {
      // Original retries once with a fresh cart when the stored cart id is stale.
      if (/cart/i.test(e.message)) { const fresh = await this.initializeCart(); return this.addToCart(variantId, fresh); }
      throw e;
    }
  }

  async updateLineQty(cart, lineId, quantity) {
    const { data } = await this.request(
      `mutation UpdateCartLines($cartId: ID!, $lines: [CartLineUpdateInput!]!) { cartLinesUpdate(cartId: $cartId, lines: $lines) { cart { ${CART_FIELDS} } } }`,
      { cartId: cart.id, lines: [{ id: lineId, quantity }] });
    this.saveLocalCart(data.cartLinesUpdate.cart);
    return data.cartLinesUpdate.cart;
  }

  async removeFromCart(cart, lineId) {
    const { data } = await this.request(
      `mutation RemoveCartLines($cartId: ID!, $lineIds: [ID!]!) { cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { cart { ${CART_FIELDS} } } }`,
      { cartId: cart.id, lineIds: [lineId] });
    this.saveLocalCart(data.cartLinesRemove.cart);
    return data.cartLinesRemove.cart;
  }

  async getProduct(handle) {
    if (this._productCache.has(handle)) return this._productCache.get(handle);
    const { data } = await this.request(`
      query GetProductByHandle($handle: String!) {
        product(handle: $handle) {
          id title handle descriptionHtml
          priceRange { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } }
          compareAtPriceRange { minVariantPrice { amount currencyCode } }
          variants(first: 100) { edges { node {
            id title availableForSale
            price { amount currencyCode } compareAtPrice { amount currencyCode }
            selectedOptions { name value } image { url altText }
          } } }
          options { name values }
          images(first: 20) { edges { node { url altText width height } } }
        }
      }`, { handle });
    const product = data.product;
    if (!product) throw new Error("Product not found");
    this._productCache.set(handle, product);
    return product;
  }

  // Localized description (original fetches descriptionHtml with language=EN/NL, Dutch fallback).
  async getDescription(handle, lang) {
    const key = handle + ":" + lang.toUpperCase();
    if (this._descCache.has(key)) return this._descCache.get(key);
    try {
      const { data } = await this.request(
        `query GetDescription($handle: String!, $language: LanguageCode!) { product(handle: $handle) { descriptionHtml } }`,
        { handle, language: lang.toUpperCase() });
      const html = data?.product?.descriptionHtml || null;
      if (html) this._descCache.set(key, html);
      return html;
    } catch { return null; }
  }

  // Max sale % per rack handle — drives the "SALE UP TO −50%" banner/labels.
  async getRackSale() {
    const entries = await Promise.all(CONFIG.collections.map(async (handle) => {
      try {
        const { data } = await this.request(`
          query RackSale($handle: String!) {
            product(handle: $handle) { variants(first: 100) { edges { node { price { amount } compareAtPrice { amount } } } } }
          }`, { handle });
        const edges = data?.product?.variants?.edges || [];
        const pct = Math.max(0, ...edges.map((e) => {
          const a = parseFloat(e.node.price.amount), n = parseFloat(e.node.compareAtPrice?.amount);
          return a > 0 && n > a ? Math.round((1 - a / n) * 100) : 0;
        }));
        return pct > 0 ? [handle, pct] : null;
      } catch { return null; }
    }));
    return new Map(entries.filter(Boolean));
  }
}
