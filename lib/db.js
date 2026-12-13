'use strict';
// Supabase data layer. Everything the app stores goes through here.
// Uses the service_role key, which bypasses RLS, so it must only ever run server-side.
const { createClient } = require('@supabase/supabase-js');

let client;
function sb() {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const missing = [!url && 'SUPABASE_URL', !key && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean);
    if (missing.length) throw new Error(`Missing environment variable: ${missing.join(' and ')}.`);
    client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}
const setClient = c => { client = c; }; // for tests

function must(res) {
  if (res.error) { const e = new Error(res.error.message); e.code = res.error.code; throw e; }
  return res.data;
}
const ago = ms => new Date(Date.now() - ms).toISOString();
const DAY = 24 * 3600e3;
const isId = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));

// ---------- row <-> object mapping ----------
const toListing = r => r && ({
  id: r.id, title: r.title, category: r.category, platform: r.platform, condition: r.condition,
  description: r.description, imageUrl: r.image_url, ebayUrl: r.ebay_url, ebayItemId: r.ebay_item_id,
  status: r.status, price: r.price == null ? null : Number(r.price), soldAt: r.sold_at,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
const fromListing = l => {
  const o = {
    title: l.title, category: l.category, platform: l.platform, condition: l.condition,
    description: l.description, image_url: l.imageUrl, ebay_url: l.ebayUrl,
    ebay_item_id: l.ebayItemId ?? null, status: l.status, price: l.price,
  };
  if (l.soldAt !== undefined) o.sold_at = l.soldAt;
  return o;
};
const toMessage = r => r && ({
  id: r.id, name: r.name, email: r.email, topic: r.topic, message: r.message, read: r.read,
  emailStatus: r.email_status, emailError: r.email_error, discordStatus: r.discord_status, createdAt: r.created_at,
});
const toNotif = r => r && ({ id: r.id, type: r.type, title: r.title, body: r.body, link: r.link, read: r.read, createdAt: r.created_at });
const toOrder = r => r && ({
  id: r.id, ebayOrderId: r.ebay_order_id, buyer: r.buyer_username, total: r.total == null ? null : Number(r.total),
  currency: r.currency, paymentStatus: r.payment_status, cancelled: r.cancelled, items: r.items || [],
  orderedAt: r.ordered_at, notified: r.notified, fulfillmentStatus: r.fulfillment_status || '',
});
const toShipment = r => r && ({
  id: r.id, direction: r.direction, carrier: r.carrier, trackingNumber: r.tracking_number, label: r.label,
  ebayOrderId: r.ebay_order_id, status: r.status, expectedDate: r.expected_date, deliveredAt: r.delivered_at,
  source: r.source, createdAt: r.created_at, updatedAt: r.updated_at,
});

// ---------- admins ----------
const adminByUsername = async u => must(await sb().from('admins').select('*').eq('username', u).maybeSingle());
const adminById = async id => isId(id) ? must(await sb().from('admins').select('*').eq('id', id).maybeSingle()) : null;
async function adminCount() {
  const r = await sb().from('admins').select('id', { count: 'exact', head: true });
  if (r.error) throw new Error(r.error.message);
  return r.count || 0;
}
const createAdmin = async (username, passwordHash) =>
  must(await sb().from('admins').insert({ username, password_hash: passwordHash }).select().single());
const setAdminPassword = async (id, passwordHash) =>
  must(await sb().from('admins').update({ password_hash: passwordHash }).eq('id', id).select());

// ---------- listings ----------
async function listings({ status, category, limit } = {}) {
  let q = sb().from('listings').select('*').order('created_at', { ascending: false });
  if (status) q = q.eq('status', status);
  if (category) q = q.eq('category', category);
  if (limit) q = q.limit(limit);
  return must(await q).map(toListing);
}
const listing = async id => isId(id) ? toListing(must(await sb().from('listings').select('*').eq('id', id).maybeSingle())) : null;
const listingByEbayItem = async itemId => toListing(must(await sb().from('listings').select('*').eq('ebay_item_id', itemId).maybeSingle()));
const createListing = async l => toListing(must(await sb().from('listings').insert(fromListing(l)).select().single()));
const updateListing = async (id, l) =>
  toListing(must(await sb().from('listings').update({ ...fromListing(l), updated_at: new Date().toISOString() }).eq('id', id).select().single()));
const deleteListing = async id => must(await sb().from('listings').delete().eq('id', id));
async function markSoldByEbayItem(itemId) {
  const rows = must(await sb().from('listings')
    .update({ status: 'sold', sold_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('ebay_item_id', itemId).eq('status', 'active').select());
  return rows.map(toListing);
}
async function platforms() {
  const rows = must(await sb().from('listings').select('platform'));
  return [...new Set(rows.map(r => r.platform).filter(Boolean))].sort();
}
async function listingCounts() {
  const rows = must(await sb().from('listings').select('status'));
  const c = { active: 0, sold: 0, hidden: 0 };
  for (const r of rows) c[r.status] = (c[r.status] || 0) + 1;
  return c;
}

// ---------- messages ----------
const createMessage = async m => toMessage(must(await sb().from('messages').insert({ name: m.name, email: m.email, topic: m.topic, message: m.message }).select().single()));
const messages = async () => must(await sb().from('messages').select('*').order('created_at', { ascending: false }).limit(500)).map(toMessage);
const message = async id => isId(id) ? toMessage(must(await sb().from('messages').select('*').eq('id', id).maybeSingle())) : null;
async function updateMessage(id, patch) {
  const o = {};
  if ('read' in patch) o.read = patch.read;
  if ('emailStatus' in patch) o.email_status = patch.emailStatus;
  if ('emailError' in patch) o.email_error = patch.emailError;
  if ('discordStatus' in patch) o.discord_status = patch.discordStatus;
  must(await sb().from('messages').update(o).eq('id', id));
}
const deleteMessage = async id => must(await sb().from('messages').delete().eq('id', id));
async function messageCountSince(since) {
  const r = await sb().from('messages').select('id', { count: 'exact', head: true }).gte('created_at', since);
  if (r.error) throw new Error(r.error.message);
  return r.count || 0;
}

// ---------- notifications ----------
const notify = async (type, title, body, link) =>
  must(await sb().from('notifications').insert({ type, title, body: body || '', link: link || null }));
const notifications = async (limit = 100) => must(await sb().from('notifications').select('*').order('created_at', { ascending: false }).limit(limit)).map(toNotif);
const notification = async id => isId(id) ? toNotif(must(await sb().from('notifications').select('*').eq('id', id).maybeSingle())) : null;
const markNotificationRead = async id => must(await sb().from('notifications').update({ read: true }).eq('id', id));
const markAllNotificationsRead = async () => must(await sb().from('notifications').update({ read: true }).eq('read', false));
const markLinkRead = async link => must(await sb().from('notifications').update({ read: true }).eq('link', link));
const deleteNotificationsByLink = async link => must(await sb().from('notifications').delete().eq('link', link));
async function counts() {
  const [m, n] = await Promise.all([
    sb().from('messages').select('id', { count: 'exact', head: true }).eq('read', false),
    sb().from('notifications').select('id', { count: 'exact', head: true }).eq('read', false),
  ]);
  if (m.error) throw new Error(m.error.message);
  if (n.error) throw new Error(n.error.message);
  return { messages: m.count || 0, notifications: n.count || 0 };
}
async function latestUnreadNotification() {
  const rows = must(await sb().from('notifications').select('*').eq('read', false).order('created_at', { ascending: false }).limit(1));
  return rows[0] ? toNotif(rows[0]) : null;
}

// ---------- settings / alerts / rate limits ----------
async function getSetting(key) {
  const row = must(await sb().from('settings').select('value').eq('key', key).maybeSingle());
  return row ? row.value : null;
}
const setSetting = async (key, value) =>
  must(await sb().from('settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' }));
const deleteSetting = async key => must(await sb().from('settings').delete().eq('key', key));

// true the first time a key is seen, false after that.
async function once(key) {
  const r = await sb().from('alert_log').insert({ key });
  if (!r.error) return true;
  if (r.error.code === '23505') return false;
  throw new Error(r.error.message);
}

async function rateLimit(key, max, windowMs) {
  const r = await sb().from('rate_limits').select('id', { count: 'exact', head: true }).eq('key', key).gte('created_at', ago(windowMs));
  if (r.error) throw new Error(r.error.message);
  if ((r.count || 0) >= max) return false;
  must(await sb().from('rate_limits').insert({ key }));
  return true;
}

// ---------- analytics ----------
const recordEvent = async (listingId, kind, visitor) => must(await sb().from('listing_events').insert({ listing_id: listingId, kind, visitor }));
const listingStats = async (since, until) => must(await sb().rpc('listing_stats', until ? { since, until } : { since })) || [];
async function siteTraffic(since, until) {
  const rows = must(await sb().rpc('site_traffic', until ? { since, until } : { since }));
  const r = (rows && rows[0]) || {};
  return { views: Number(r.views || 0), visitors: Number(r.visitors || 0), clicks: Number(r.clicks || 0) };
}

// ---------- eBay orders ----------
const order = async ebayOrderId => toOrder(must(await sb().from('ebay_orders').select('*').eq('ebay_order_id', ebayOrderId).maybeSingle()));
async function saveOrder(o) {
  must(await sb().from('ebay_orders').upsert({
    ebay_order_id: o.ebayOrderId, buyer_username: o.buyer, total: o.total, currency: o.currency,
    payment_status: o.paymentStatus, cancelled: o.cancelled, items: o.items, ordered_at: o.orderedAt, notified: o.notified,
    fulfillment_status: o.fulfillmentStatus || null,
  }, { onConflict: 'ebay_order_id' }));
}
const ordersSince = async since => must(await sb().from('ebay_orders').select('*').gte('ordered_at', since).order('ordered_at', { ascending: false }).limit(1000)).map(toOrder);
const anonymizeBuyer = async username => must(await sb().from('ebay_orders').update({ buyer_username: '[deleted]' }).eq('buyer_username', username));


// ---------- shipments ----------
async function shipments({ direction, limit = 200 } = {}) {
  let q = sb().from('shipments').select('*').order('created_at', { ascending: false }).limit(limit);
  if (direction) q = q.eq('direction', direction);
  return must(await q).map(toShipment);
}
const shipment = async id => isId(id) ? toShipment(must(await sb().from('shipments').select('*').eq('id', id).maybeSingle())) : null;
const shipmentsForOrder = async orderId => must(await sb().from('shipments').select('*').eq('ebay_order_id', orderId)).map(toShipment);
const createShipment = async s => toShipment(must(await sb().from('shipments').insert({
  direction: s.direction, carrier: s.carrier, tracking_number: s.trackingNumber, label: s.label || '',
  ebay_order_id: s.ebayOrderId || null, status: s.status, expected_date: s.expectedDate || null,
  delivered_at: s.status === 'delivered' ? new Date().toISOString() : null, source: s.source || 'manual',
}).select().single()));
const updateShipment = async (id, status, deliveredAt) => must(await sb().from('shipments')
  .update({ status, delivered_at: status === 'delivered' ? (deliveredAt || new Date().toISOString()) : null, updated_at: new Date().toISOString() }).eq('id', id));
const deleteShipment = async id => must(await sb().from('shipments').delete().eq('id', id));

// Paid, not-cancelled eBay orders (last 30 days) that have no tracking number recorded yet.
async function ordersAwaitingShipment() {
  const [orders, ships] = await Promise.all([ordersSince(ago(30 * DAY)), must(await sb().from('shipments').select('ebay_order_id').limit(1000))]);
  const shipped = new Set(ships.map(x => x.ebay_order_id).filter(Boolean));
  return orders.filter(o => o.paymentStatus === 'PAID' && !o.cancelled && o.fulfillmentStatus !== 'FULFILLED' && !shipped.has(o.ebayOrderId));
}

// ---------- housekeeping ----------
async function prune() {
  await sb().from('rate_limits').delete().lt('created_at', ago(DAY));
  await sb().from('alert_log').delete().lt('created_at', ago(60 * DAY));
  await sb().from('notifications').delete().lt('created_at', ago(90 * DAY));
  await sb().from('listing_events').delete().lt('created_at', ago(400 * DAY));
  await sb().from('shipments').delete().eq('status', 'delivered').lt('delivered_at', ago(180 * DAY));
}

module.exports = {
  sb, setClient, isId, ago, DAY,
  adminByUsername, adminById, adminCount, createAdmin, setAdminPassword,
  listings, listing, listingByEbayItem, createListing, updateListing, deleteListing, markSoldByEbayItem, platforms, listingCounts,
  createMessage, messages, message, updateMessage, deleteMessage, messageCountSince,
  notify, notifications, notification, markNotificationRead, markAllNotificationsRead, markLinkRead, deleteNotificationsByLink, counts, latestUnreadNotification,
  getSetting, setSetting, deleteSetting, once, rateLimit,
  recordEvent, listingStats, siteTraffic,
  order, saveOrder, ordersSince, anonymizeBuyer, prune,
  shipments, shipment, shipmentsForOrder, createShipment, updateShipment, deleteShipment, ordersAwaitingShipment,
};