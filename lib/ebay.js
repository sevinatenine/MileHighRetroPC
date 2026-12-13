'use strict';
// eBay integration:
//  1. Orders sync (Sell Fulfillment API, read-only): detects purchases, marks listings sold, alerts you.
//  2. Auto-fill a listing from its eBay link (Browse API, best effort: eBay may restrict it for your account).
//  3. The "marketplace account deletion" endpoint eBay requires of production apps.
const crypto = require('crypto');
const db = require('./db');
const auth = require('./auth');
const discord = require('./discord');
const { ebayItemId } = require('./html');
const shipping = require('./shipping');

const SCOPE_ORDERS = 'https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly';
const SCOPE_PUBLIC = 'https://api.ebay.com/oauth/api_scope';
const sandbox = () => process.env.EBAY_ENV === 'sandbox';
const api = () => (sandbox() ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com');
const authUrl = () => (sandbox() ? 'https://auth.sandbox.ebay.com/oauth2/authorize' : 'https://auth.ebay.com/oauth2/authorize');

const haveKeys = () => Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET);
const configured = () => haveKeys() && Boolean(process.env.EBAY_RUNAME);

async function fetchJson(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { /* non-JSON body */ }
    if (!res.ok) {
      const e = new Error(`eBay ${res.status}: ${(json.error_description || json.errors?.[0]?.message || text || '').toString().slice(0, 200)}`);
      e.status = res.status;
      throw e;
    }
    return json;
  } catch (e) {
    if (e.name === 'AbortError') { const x = new Error('eBay timed out.'); x.status = 0; throw x; }
    throw e;
  } finally { clearTimeout(t); }
}

function tokenRequest(params) {
  const basic = Buffer.from(`${process.env.EBAY_CLIENT_ID}:${process.env.EBAY_CLIENT_SECRET}`).toString('base64');
  return fetchJson(`${api()}/identity/v1/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
    body: new URLSearchParams(params).toString(),
  });
}

// ---------- connect / disconnect ----------
const connectUrl = adminId => `${authUrl()}?${new URLSearchParams({
  client_id: process.env.EBAY_CLIENT_ID, response_type: 'code', redirect_uri: process.env.EBAY_RUNAME,
  scope: SCOPE_ORDERS, state: auth.makeState(adminId),
})}`;

let userTok = { token: '', exp: 0 };
let appTok = { token: '', exp: 0 };

async function finishConnect(code) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: process.env.EBAY_RUNAME });
  if (!t.refresh_token) throw new Error('eBay did not return a refresh token.');
  await db.setSetting('ebay:conn', {
    refresh: auth.seal(t.refresh_token),
    refreshExpires: new Date(Date.now() + (Number(t.refresh_token_expires_in) || 47304000) * 1000).toISOString(),
    connectedAt: new Date().toISOString(),
  });
  await db.deleteSetting('ebay:last_error');
  userTok = { token: t.access_token || '', exp: Date.now() + (Number(t.expires_in) || 0) * 1000 };
}
async function disconnect() {
  await db.deleteSetting('ebay:conn');
  await db.deleteSetting('ebay:cursor');
  userTok = { token: '', exp: 0 };
}

async function userToken() {
  if (userTok.token && userTok.exp > Date.now() + 60e3) return userTok.token;
  const conn = await db.getSetting('ebay:conn');
  const refresh = conn && auth.open(conn.refresh);
  if (!refresh) { const e = new Error('eBay is not connected.'); e.code = 'not_connected'; throw e; }
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, scope: SCOPE_ORDERS });
    userTok = { token: t.access_token, exp: Date.now() + Number(t.expires_in || 7200) * 1000 };
    return userTok.token;
  } catch (e) {
    if (e.status === 400 || e.status === 401) e.code = 'reauth';
    throw e;
  }
}
async function appToken() {
  if (appTok.token && appTok.exp > Date.now() + 60e3) return appTok.token;
  const t = await tokenRequest({ grant_type: 'client_credentials', scope: SCOPE_PUBLIC });
  appTok = { token: t.access_token, exp: Date.now() + Number(t.expires_in || 7200) * 1000 };
  return appTok.token;
}

// ---------- orders ----------
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
function normalizeOrder(o) {
  return {
    ebayOrderId: o.orderId,
    buyer: o.buyer?.username || null,
    total: num(o.pricingSummary?.total?.value),
    currency: o.pricingSummary?.total?.currency || 'USD',
    paymentStatus: o.orderPaymentStatus || '',
    cancelled: o.cancelStatus?.cancelState === 'CANCELED',
    orderedAt: o.creationDate || null,
    fulfillmentStatus: o.orderFulfillmentStatus || '',
    items: (o.lineItems || []).map(li => ({
      itemId: li.legacyItemId ? String(li.legacyItemId) : null,
      title: String(li.title || 'eBay item'),
      qty: Number(li.quantity) || 1,
      price: num(li.total?.value ?? li.lineItemCost?.value),
    })),
  };
}

async function fetchOrders(sinceISO) {
  const tok = await userToken();
  const out = [];
  for (let page = 0; page < 10; page++) {
    const filter = `creationdate:[${sinceISO}..]`;
    const r = await fetchJson(`${api()}/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=100&offset=${page * 100}`,
      { headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' } }, 10000);
    const orders = r.orders || [];
    out.push(...orders);
    if (orders.length < 100) break;
  }
  return out;
}

// Tracking numbers the seller entered (or bought a label for) on eBay. Read-only; empty if none yet.
async function fetchShipments(orderId) {
  const tok = await userToken();
  const r = await fetchJson(`${api()}/sell/fulfillment/v1/order/${encodeURIComponent(orderId)}/shipping_fulfillment`,
    { headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' } });
  return (r.fulfillments || []).filter(f => f.shipmentTrackingNumber)
    .map(f => ({ number: shipping.cleanNumber(f.shipmentTrackingNumber), code: f.shippingCarrierCode || '' }));
}

const fmtMoney = (n, cur = 'USD') => (n == null ? 'unknown' : `${cur === 'USD' ? '$' : ''}${n.toFixed(2)}${cur === 'USD' ? '' : ' ' + cur}`);
const site = () => String(process.env.SITE_URL || '').replace(/\/+$/, '');

async function announceSale(o) {
  const lines = o.items.map(i => `• ${i.qty > 1 ? i.qty + '× ' : ''}${i.title}${i.price != null ? ` (${fmtMoney(i.price, o.currency)})` : ''}`);
  await db.notify('sale', `eBay sale: ${fmtMoney(o.total, o.currency)}`, o.items.map(i => i.title).join(', ').slice(0, 140), '/admin/listings');
  await discord.send('sales', {
    ping: true,
    embeds: [discord.embed({
      kind: 'sale', title: `💰 eBay sale: ${fmtMoney(o.total, o.currency)}`, description: lines.join('\n'),
      fields: [{ name: 'Buyer', value: o.buyer || 'unknown', inline: true }, { name: 'Order', value: o.ebayOrderId, inline: true }],
      footer: 'Time to pack and ship it.',
    })],
  });
}

async function recordFailure(e) {
  const reauth = e.code === 'reauth';
  const message = reauth ? 'The eBay connection expired or was revoked. Reconnect it under Admin > Integrations.' : e.message;
  await db.setSetting('ebay:last_error', { at: new Date().toISOString(), message });
  // One alert per 6 hours, not one per 15-minute run.
  if (await db.once(`ebayfail:${Math.floor(Date.now() / (6 * 3600e3))}`)) {
    await db.notify('ebay_error', 'eBay sync problem', message, '/admin/integrations');
    await discord.send('alerts', { embeds: [discord.embed({ kind: 'warn', title: '⚠️ eBay sync problem', description: message })] });
  }
}

async function syncOrders() {
  if (!configured()) return { skipped: 'eBay keys are not set' };
  const conn = await db.getSetting('ebay:conn');
  if (!conn) return { skipped: 'eBay is not connected' };
  const cursor = await db.getSetting('ebay:cursor');
  const baseline = !cursor; // first run: record the last 30 days quietly, no alerts
  // Always look back at least 14 days so an order marked shipped later (tracking added) is still picked up.
  const since = baseline ? new Date(Date.now() - 30 * db.DAY) : new Date(Math.min(new Date(cursor).getTime() - db.DAY, Date.now() - 14 * db.DAY));

  let raw;
  try { raw = await fetchOrders(since.toISOString()); } catch (e) { await recordFailure(e); return { error: e.message }; }

  const orders = raw.map(normalizeOrder).filter(o => o.ebayOrderId)
    .sort((a, b) => String(a.orderedAt).localeCompare(String(b.orderedAt)));
  const autoSold = process.env.AUTO_MARK_SOLD !== 'false';
  let sales = 0, imported = 0, lookups = 0, newest = cursor || null;

  for (const o of orders) {
    const prev = await db.order(o.ebayOrderId);
    const paid = o.paymentStatus === 'PAID' && !o.cancelled;
    let notified = prev ? prev.notified : false;

    if (paid && autoSold) for (const it of o.items) if (it.itemId) await db.markSoldByEbayItem(it.itemId);
    if (paid && !notified) { notified = true; sales++; if (!baseline) await announceSale(o); }
    if (prev && prev.notified && !prev.cancelled && o.cancelled && !baseline) {
      await db.notify('sale_cancelled', 'eBay order cancelled', `${o.items.map(i => i.title).join(', ').slice(0, 120)} (order ${o.ebayOrderId})`, '/admin/listings');
      await discord.send('sales', { embeds: [discord.embed({ kind: 'warn', title: '↩️ eBay order cancelled', description: o.items.map(i => `• ${i.title}`).join('\n'), fields: [{ name: 'Order', value: o.ebayOrderId, inline: true }] })] });
    }
    await db.saveOrder({ ...o, notified });

    // Seller already shipped it on eBay: pull the tracking number in so it shows under Shipments.
    if (paid && ['FULFILLED', 'IN_PROGRESS'].includes(o.fulfillmentStatus) && lookups < 5 && !(await db.shipmentsForOrder(o.ebayOrderId)).length) {
      lookups++;
      try {
        for (const f of await fetchShipments(o.ebayOrderId)) {
          try {
            await db.createShipment({ direction: 'outgoing', carrier: shipping.carrierFromEbay(f.code, f.number), trackingNumber: f.number,
              label: o.items.map(i => i.title).join(', ').slice(0, 100), ebayOrderId: o.ebayOrderId, status: 'shipped', source: 'ebay' });
            imported++;
          } catch (e) { if (e.code !== '23505') throw e; } // already tracked by hand
        }
      } catch (e) { console.error('shipping import', o.ebayOrderId, e.message); }
    }
    if (o.orderedAt && (!newest || o.orderedAt > newest)) newest = o.orderedAt;
  }

  if (newest) await db.setSetting('ebay:cursor', newest);
  await db.setSetting('ebay:last_sync', { at: new Date().toISOString(), orders: orders.length, sales, baseline, imported });
  await db.deleteSetting('ebay:last_error');
  return { orders: orders.length, sales, baseline, imported };
}

// ---------- auto-fill from a listing link (best effort) ----------
async function lookupItem(url) {
  const id = ebayItemId(url);
  if (!id) return { error: 'Use the full eBay item link (ebay.com/itm/123456789012) so the item number can be read.' };
  if (!haveKeys()) return { error: 'Add your eBay keys (EBAY_CLIENT_ID and EBAY_CLIENT_SECRET) to turn on auto-fill.' };
  try {
    const tok = await appToken();
    const r = await fetchJson(`${api()}/buy/browse/v1/item/get_item_by_legacy_id?legacy_item_id=${id}`,
      { headers: { Authorization: `Bearer ${tok}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' } });
    return { item: { itemId: id, title: r.title || '', price: num(r.price?.value), imageUrl: r.image?.imageUrl || '', condition: r.condition || '', description: r.shortDescription || '' } };
  } catch (e) {
    if (e.status === 401 || e.status === 403) return { error: 'eBay did not allow that lookup (the Browse API can need extra approval on your developer account). Fill the form in by hand.' };
    if (e.status === 404) return { error: 'eBay could not find that item. It may have ended, or it is a multi-variation listing.' };
    return { error: e.message };
  }
}

// ---------- marketplace account deletion (required for production keys) ----------
const deletionEndpoint = () => process.env.EBAY_DELETION_ENDPOINT || `${site()}/ebay/account-deletion`;
const deletionChallenge = code =>
  crypto.createHash('sha256').update(String(code) + (process.env.EBAY_VERIFICATION_TOKEN || '') + deletionEndpoint()).digest('hex');

async function status() {
  const [conn, lastSync, lastError] = await Promise.all([db.getSetting('ebay:conn'), db.getSetting('ebay:last_sync'), db.getSetting('ebay:last_error')]);
  return {
    keys: haveKeys(), configured: configured(), connected: Boolean(conn),
    connectedAt: conn?.connectedAt || null, refreshExpires: conn?.refreshExpires || null,
    lastSync: lastSync || null, lastError: lastError || null,
  };
}

module.exports = {
  configured, haveKeys, connectUrl, finishConnect, disconnect, syncOrders, lookupItem, status,
  deletionChallenge, deletionEndpoint, normalizeOrder, fmtMoney,
};