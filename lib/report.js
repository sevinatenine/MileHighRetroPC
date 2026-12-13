'use strict';
// Weekly status report: traffic, top items, eBay sales, messages, inventory, things that need attention.
const db = require('./db');
const ebay = require('./ebay');
const discord = require('./discord');
const mail = require('./mail');

const site = () => String(process.env.SITE_URL || '').replace(/\/+$/, '');
const money = (n, cur = 'USD') => `${cur === 'USD' ? '$' : ''}${Number(n || 0).toFixed(2)}${cur === 'USD' ? '' : ' ' + cur}`;
function delta(now, prev) {
  if (!prev) return now ? 'new' : 'no change';
  const p = Math.round(((now - prev) / prev) * 100);
  return `${p >= 0 ? '+' : ''}${p}%`;
}

async function build(now = Date.now()) {
  const week = 7 * db.DAY;
  const since = new Date(now - week).toISOString();
  const prevSince = new Date(now - 2 * week).toISOString();
  const [traffic, prev, stats, all, counts, orders, messagesIn, unread, eb, toShipOrders, allShips] = await Promise.all([
    db.siteTraffic(since), db.siteTraffic(prevSince, since), db.listingStats(since), db.listings(), db.listingCounts(),
    db.ordersSince(since), db.messageCountSince(since), db.counts(), ebay.status(),
    db.ordersAwaitingShipment(), db.shipments(),
  ]);
  const byId = new Map(all.map(l => [l.id, l]));
  const top = [...stats].sort((a, b) => b.views - a.views).slice(0, 5)
    .map(s => ({ title: byId.get(s.listing_id)?.title || '(deleted listing)', views: Number(s.views), visitors: Number(s.unique_viewers), clicks: Number(s.clicks) }));
  const seen = new Set(stats.map(s => s.listing_id));
  const stale = all.filter(l => l.status === 'active' && !seen.has(l.id) && new Date(l.createdAt) < new Date(since)).slice(0, 5).map(l => l.title);
  const paid = orders.filter(o => o.paymentStatus === 'PAID' && !o.cancelled);
  const revenue = paid.reduce((n, o) => n + (o.total || 0), 0);
  const warnings = [];
  if (eb.configured && !eb.connected) warnings.push('eBay is not connected, so sales are not being tracked.');
  if (eb.lastError) warnings.push(`eBay sync error: ${eb.lastError.message}`);
  if (eb.refreshExpires && new Date(eb.refreshExpires).getTime() - now < 30 * db.DAY) warnings.push('The eBay connection expires within 30 days. Reconnect it under Integrations.');
  const open = allShips.filter(x => x.status !== 'delivered');
  const shipping = { toShip: toShipOrders.length, outgoing: open.filter(x => x.direction === 'outgoing').length, incoming: open.filter(x => x.direction === 'incoming').length };
  if (shipping.toShip) warnings.push(`${shipping.toShip} paid order${shipping.toShip === 1 ? ' has' : 's have'} no tracking number yet.`);
  if (unread.messages) warnings.push(`${unread.messages} unread message${unread.messages === 1 ? '' : 's'}.`);
  return {
    from: since, to: new Date(now).toISOString(), traffic, prev, top, stale, counts, messagesIn, warnings, shipping,
    sales: { count: paid.length, revenue, currency: paid[0]?.currency || 'USD', ebayConnected: eb.connected, items: paid.flatMap(o => o.items.map(i => i.title)).slice(0, 8) },
  };
}

const ctr = t => (t.views ? `${Math.round((t.clicks / t.views) * 100)}%` : '0%');

function toText(r) {
  const t = r.traffic, p = r.prev;
  const L = [];
  L.push('Mile High Retro + PC: weekly report', `${r.from.slice(0, 10)} to ${r.to.slice(0, 10)}`, '');
  L.push('TRAFFIC',
    `  Item page views:   ${t.views} (${delta(t.views, p.views)} vs last week)`,
    `  Unique visitors:   ${t.visitors} (${delta(t.visitors, p.visitors)})`,
    `  Clicks to eBay:    ${t.clicks} (${delta(t.clicks, p.clicks)}), ${ctr(t)} of views`, '');
  L.push('EBAY SALES', r.sales.ebayConnected
    ? `  ${r.sales.count} sale${r.sales.count === 1 ? '' : 's'}, ${money(r.sales.revenue, r.sales.currency)}${r.sales.items.length ? '\n  ' + r.sales.items.map(i => `- ${i}`).join('\n  ') : ''}`
    : '  Not tracked (eBay is not connected).', '');
  L.push('MOST VIEWED', ...(r.top.length ? r.top.map(i => `  ${i.title}: ${i.views} views, ${i.visitors} visitors, ${i.clicks} clicks`) : ['  No item views yet.']), '');
  L.push('INVENTORY', `  ${r.counts.active} active, ${r.counts.sold} sold, ${r.counts.hidden} hidden`);
  if (r.stale.length) L.push('  No views this week:', ...r.stale.map(s => `  - ${s}`));
  L.push('', 'PACKAGES', `  ${r.shipping.toShip} to ship, ${r.shipping.outgoing} outgoing in transit, ${r.shipping.incoming} incoming`);
  L.push('', 'MESSAGES', `  ${r.messagesIn} new this week`);
  if (r.warnings.length) L.push('', 'NEEDS ATTENTION', ...r.warnings.map(w => `  - ${w}`));
  if (site()) L.push('', `${site()}/admin/analytics`);
  return L.join('\n');
}

function toEmbed(r) {
  const t = r.traffic, p = r.prev;
  const fields = [
    { name: '👀 Item views', value: `${t.views} (${delta(t.views, p.views)})`, inline: true },
    { name: '🙋 Visitors', value: `${t.visitors} (${delta(t.visitors, p.visitors)})`, inline: true },
    { name: '🛒 Clicks to eBay', value: `${t.clicks} (${delta(t.clicks, p.clicks)}), ${ctr(t)} of views`, inline: true },
    { name: '💰 eBay sales', value: r.sales.ebayConnected ? `${r.sales.count} sold, ${money(r.sales.revenue, r.sales.currency)}` : 'Not tracked (eBay not connected)', inline: true },
    { name: '✉️ New messages', value: String(r.messagesIn), inline: true },
    { name: '🚚 Packages', value: `${r.shipping.toShip} to ship, ${r.shipping.outgoing} outgoing, ${r.shipping.incoming} incoming`, inline: true },
    { name: '📦 Inventory', value: `${r.counts.active} active, ${r.counts.sold} sold, ${r.counts.hidden} hidden`, inline: true },
    { name: '🔥 Most viewed', value: r.top.length ? r.top.map((i, n) => `${n + 1}. ${i.title}: ${i.views} views, ${i.clicks} clicks`).join('\n') : 'No item views yet.' },
  ];
  if (r.stale.length) fields.push({ name: '😴 No views this week', value: r.stale.map(s => `• ${s}`).join('\n') });
  if (r.warnings.length) fields.push({ name: '⚠️ Needs attention', value: r.warnings.map(w => `• ${w}`).join('\n') });
  return discord.embed({
    kind: 'report', title: `📊 Weekly report: ${r.from.slice(5, 10)} to ${r.to.slice(5, 10)}`,
    url: site() ? `${site()}/admin/analytics` : undefined, fields,
  });
}

function weekKey(d = new Date()) {
  const x = new Date(d); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10); // Monday of this week
}

async function deliver({ force = false } = {}) {
  if (!force && !(await db.once('weekly:' + weekKey()))) return { skipped: 'already sent this week' };
  const r = await build();
  const [d, m] = await Promise.all([
    discord.send('reports', { embeds: [toEmbed(r)] }),
    mail.send({ subject: `[Mile High Retro + PC] Weekly report, ${r.from.slice(0, 10)} to ${r.to.slice(0, 10)}`, text: toText(r) }),
  ]);
  await db.notify('report', 'Weekly report is ready', `${r.traffic.views} views, ${r.traffic.clicks} eBay clicks, ${r.sales.count} sales`, '/admin/analytics');
  return { discord: d, email: m };
}

module.exports = { build, toText, toEmbed, deliver, weekKey, delta };