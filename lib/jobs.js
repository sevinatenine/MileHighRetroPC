'use strict';
// Work done by the scheduled functions (and by the "Sync now" / "Send report" buttons in the admin).
const db = require('./db');
const ebay = require('./ebay');
const discord = require('./discord');
const report = require('./report');

const site = () => String(process.env.SITE_URL || '').replace(/\/+$/, '');
const envNum = (k, d) => { const n = Number(process.env[k]); return Number.isFinite(n) && n > 0 ? n : d; };

// Alert (once per item per day) when an item gets unusual attention in the last 24 hours.
async function checkHot() {
  const hotViews = envNum('HOT_VIEWS', 10), hotClicks = envNum('HOT_CLICKS', 3);
  const [stats, active] = await Promise.all([db.listingStats(db.ago(db.DAY)), db.listings({ status: 'active' })]);
  const byId = new Map(active.map(l => [l.id, l]));
  const day = new Date().toISOString().slice(0, 10);
  let alerts = 0;
  for (const s of stats) {
    const l = byId.get(s.listing_id);
    if (!l) continue;
    const viewers = Number(s.unique_viewers), clicks = Number(s.clicks);
    if (viewers < hotViews && clicks < hotClicks) continue;
    if (!(await db.once(`hot:${l.id}:${day}`))) continue;
    alerts++;
    const summary = `${viewers} visitor${viewers === 1 ? '' : 's'} and ${clicks} click${clicks === 1 ? '' : 's'} to eBay in 24 hours`;
    await db.notify('hot', `Hot item: ${l.title}`, summary, '/admin/analytics');
    await discord.send('alerts', {
      embeds: [discord.embed({
        kind: 'hot', title: `🔥 ${l.title}`, url: site() ? `${site()}/listing/${l.id}` : undefined,
        description: `Getting lots of attention: ${summary}.`,
        fields: [{ name: 'Price', value: l.price != null ? `$${l.price.toFixed(2)}` : 'on eBay', inline: true }, { name: 'Status', value: l.status, inline: true }],
        footer: 'Consider raising the price or making sure the eBay listing is in good shape.',
      })],
    });
  }
  return { alerts };
}

// Alert once per order when a paid eBay order still has no tracking number after SHIP_ALERT_HOURS (default 48).
async function checkShipping() {
  const hours = envNum('SHIP_ALERT_HOURS', 48);
  const late = (await db.ordersAwaitingShipment()).filter(o => o.orderedAt && Date.now() - new Date(o.orderedAt).getTime() > hours * 3600e3);
  let alerts = 0;
  for (const o of late) {
    if (!(await db.once(`unshipped:${o.ebayOrderId}`))) continue;
    alerts++;
    const what = o.items.map(i => i.title).join(', ').slice(0, 140) || 'eBay order';
    await db.notify('shipping', 'Order still needs shipping', `${what} (ordered over ${hours}h ago, no tracking yet)`, '/admin/shipments');
    await discord.send('alerts', {
      ping: true,
      embeds: [discord.embed({
        kind: 'warn', title: '📦 Order still needs shipping', description: o.items.map(i => `• ${i.title}`).join('\n'),
        fields: [{ name: 'Order', value: o.ebayOrderId, inline: true }, { name: 'Ordered', value: String(o.orderedAt).slice(0, 10), inline: true }],
        url: site() ? `${site()}/admin/shipments` : undefined, footer: `No tracking number after ${hours} hours.`,
      })],
    });
  }
  return { alerts };
}

async function beat(name, result) { try { await db.setSetting(`cron:${name}`, { at: new Date().toISOString(), result }); } catch { /* heartbeat is best effort */ } }

async function runSync() {
  const out = {};
  try { out.ebay = await ebay.syncOrders(); } catch (e) { out.ebay = { error: String(e.message || e) }; }
  try { out.hot = await checkHot(); } catch (e) { out.hot = { error: String(e.message || e) }; }
  try { out.shipping = await checkShipping(); } catch (e) { out.shipping = { error: String(e.message || e) }; }
  await beat('sync', out);
  return out;
}

async function runWeekly({ force = false } = {}) {
  const out = {};
  try { out.report = await report.deliver({ force }); } catch (e) { out.report = { error: String(e.message || e) }; }
  if (!force) { try { await db.prune(); out.pruned = true; } catch (e) { out.pruned = String(e.message || e); } }
  await beat('weekly', out);
  return out;
}

module.exports = { checkHot, checkShipping, runSync, runWeekly };