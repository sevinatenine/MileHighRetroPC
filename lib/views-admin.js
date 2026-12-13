'use strict';
const { html, raw, money, fmtDate } = require('./html');
const { TOPICS } = require('./views-public');
const shipping = require('./shipping');

const csrfField = ctx => html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;
const post = (ctx, action, label, cls = 'btn ghost', confirm = '') =>
  html`<form method="post" action="${action}" ${confirm ? raw(`data-confirm="${confirm}"`) : ''}>${csrfField(ctx)}<button class="${cls}">${label}</button></form>`;

function layout(ctx, title, body) {
  const c = ctx.counts || { messages: 0, notifications: 0 };
  const link = (href, label, key) => html`<a href="${href}" ${ctx.active === key ? raw('aria-current="page"') : ''}>${label}${key === 'messages' || key === 'notifications'
    ? html` <span class="badge" data-badge="${key}" ${c[key] ? '' : raw('hidden')}>${c[key]}</span>` : ''}</a>`;
  return '<!doctype html>' + html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} | Admin</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;700;800&family=Work+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/admin.css">
</head>
<body class="admin">
<div class="shell">
  <aside class="side">
    <a class="brand" href="/admin">Mile High <span>Admin</span></a>
    <nav aria-label="Admin">
      ${link('/admin', 'Dashboard', 'dashboard')}
      ${link('/admin/listings', 'Listings', 'listings')}
      ${link('/admin/shipments', 'Shipments', 'shipments')}
      ${link('/admin/analytics', 'Analytics', 'analytics')}
      ${link('/admin/messages', 'Messages', 'messages')}
      ${link('/admin/notifications', 'Notifications', 'notifications')}
      ${link('/admin/integrations', 'Integrations', 'integrations')}
      ${link('/admin/account', 'Account', 'account')}
    </nav>
    <a class="viewsite" href="/" target="_blank" rel="noopener">View site</a>
    <form method="post" action="/admin/logout">${csrfField(ctx)}<button class="linkbtn">Log out</button></form>
  </aside>
  <main class="content" id="main">
    ${ctx.flash ? html`<p class="notice ok" role="status">${ctx.flash}</p>` : ''}
    ${ctx.flashBad ? html`<p class="notice bad" role="alert">${ctx.flashBad}</p>` : ''}
    ${body}
  </main>
</div>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
<script src="/admin.js" defer></script>
</body>
</html>`.s;
}

function login(ctx) {
  return '<!doctype html>' + html`<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Admin login</title>
<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/admin.css"></head>
<body class="admin"><main class="wrap narrow">
<h1>Admin login</h1>
${ctx.error ? html`<p class="notice bad" role="alert">${ctx.error}</p>` : ''}
<form method="post" action="/admin/login" class="form">
  <label>Username<input name="username" autocomplete="username" required autofocus></label>
  <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
  <button class="btn" type="submit">Log in</button>
</form></main></body></html>`.s;
}

function notifList(items) {
  if (!items.length) return html`<p class="empty">Nothing yet. Messages, eBay sales, hot items and problems show up here.</p>`;
  return html`<ul class="notifs">${items.map(n => html`<li class="${n.read ? '' : 'unread'}">
    <a href="/admin/notifications/${n.id}/open"><strong>${n.title}</strong><span>${n.body}</span><time>${fmtDate(n.createdAt)}</time></a></li>`)}</ul>`;
}

function dashboard(ctx) {
  const { stats, recent, warnings } = ctx;
  return layout(ctx, 'Dashboard', html`
<h1>Dashboard</h1>
${warnings.map(w => html`<p class="notice bad">${w.text} ${w.href ? html`<a href="${w.href}">${w.label || 'Set up'}</a>` : ''}</p>`)}
<div class="stats">
  <a href="/admin/messages"><strong>${stats.unreadMessages}</strong> unread messages</a>
  <a href="/admin/listings"><strong>${stats.activeListings}</strong> active listings</a>
  <a href="/admin/listings"><strong>${stats.soldListings}</strong> sold</a>
  <a href="/admin/shipments"><strong>${stats.toShip}</strong> to ship</a>
  <a href="/admin/shipments"><strong>${stats.incoming}</strong> incoming packages</a>
  <a href="/admin/analytics"><strong>${stats.views7}</strong> item views, 7 days</a>
  <a href="/admin/analytics"><strong>${stats.clicks7}</strong> eBay clicks, 7 days</a>
</div>
<h2>Recent notifications</h2>
${notifList(recent)}
<p class="actions"><a class="btn" href="/admin/listings/new">New listing</a><a class="btn ghost" href="/admin/listings/import">Import from eBay links</a></p>`);
}

const notifications = ctx => layout(ctx, 'Notifications', html`
<h1>Notifications</h1>
${post(ctx, '/admin/notifications/read-all', 'Mark all as read')}
${notifList(ctx.items)}`);

const STATUS = { active: 'Active', sold: 'Sold', hidden: 'Hidden' };
const CATEGORY = { console: 'Console', pc: 'PC', other: 'Other' };

function listings(ctx) {
  const rows = ctx.items.map(l => {
    const s = ctx.stats[l.id] || { views: 0, clicks: 0 };
    return html`<tr>
    <td><strong><a href="/listing/${l.id}" target="_blank" rel="noopener">${l.title}</a></strong><br><small>${[l.platform, l.condition].filter(Boolean).join(', ')}</small></td>
    <td>${CATEGORY[l.category]}</td>
    <td>${l.price != null ? money(l.price) : 'none'}</td>
    <td><span class="pill ${l.status}">${STATUS[l.status]}</span></td>
    <td>${s.views} / ${s.clicks}</td>
    <td><a href="${l.ebayUrl}" target="_blank" rel="noopener noreferrer">eBay</a></td>
    <td class="row-actions"><a href="/admin/listings/${l.id}/edit">Edit</a>
      <form method="post" action="/admin/listings/${l.id}/delete" data-confirm="Delete this listing?">${csrfField(ctx)}<button class="linkbtn danger">Delete</button></form></td>
  </tr>`;
  });
  return layout(ctx, 'Listings', html`
<h1>Listings</h1>
<p class="actions"><a class="btn" href="/admin/listings/new">New listing</a><a class="btn ghost" href="/admin/listings/import">Import from eBay links</a></p>
${ctx.items.length ? html`<div class="tablewrap"><table><thead><tr><th>Item</th><th>Type</th><th>Price</th><th>Status</th><th>Views / clicks (7d)</th><th>Link</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
  : html`<p class="empty">No listings yet. Paste an eBay link and the site fills in the rest.</p>`}`);
}

function listingForm(ctx) {
  const l = ctx.form || {};
  const err = k => ctx.errors && ctx.errors[k] ? html`<span class="field-error">${ctx.errors[k]}</span>` : '';
  const opts = (map, cur) => Object.entries(map).map(([k, v]) => html`<option value="${k}" ${cur === k ? raw('selected') : ''}>${v}</option>`);
  const action = ctx.id ? `/admin/listings/${ctx.id}` : '/admin/listings';
  return layout(ctx, ctx.id ? 'Edit listing' : 'New listing', html`
<h1>${ctx.id ? 'Edit listing' : 'New listing'}</h1>
<form method="post" action="${action}" class="form stack" novalidate>
  ${csrfField(ctx)}
  <input type="hidden" name="_id" value="${ctx.id || ''}">
  <label>eBay link ${err('ebayUrl')}<input name="ebayUrl" type="url" value="${l.ebayUrl || ''}" maxlength="500" placeholder="https://www.ebay.com/itm/..." required>
    <small>Use the full item link (ebay.com/itm/...) so eBay sales can be matched to this listing automatically. Visitors who click Buy on eBay go here.</small></label>
  <p class="actions"><button class="btn ghost" type="submit" formaction="/admin/listings/autofill" formnovalidate>Fill from eBay link</button></p>
  <label>Title ${err('title')}<input name="title" value="${l.title || ''}" maxlength="120" required></label>
  <div class="two">
    <label>Type<select name="category">${opts(CATEGORY, l.category || 'console')}</select></label>
    <label>Status<select name="status">${opts(STATUS, l.status || 'active')}</select></label>
  </div>
  <div class="two">
    <label>Platform<input name="platform" value="${l.platform || ''}" maxlength="60" list="platforms" placeholder="Nintendo 64"></label>
    <label>Condition<input name="condition" value="${l.condition || ''}" maxlength="40" list="conditions" placeholder="Tested and working"></label>
  </div>
  <datalist id="platforms">${(ctx.platforms || []).map(p => html`<option value="${p}">`)}</datalist>
  <datalist id="conditions"><option value="Tested and working"><option value="Refurbished"><option value="Used"><option value="For parts or repair"></datalist>
  <label>Price (USD) ${err('price')}<input name="price" inputmode="decimal" value="${l.price ?? ''}" placeholder="149.99"><small>Leave blank to show "Price on eBay".</small></label>
  <label>Photo link ${err('imageUrl')}<input name="imageUrl" type="url" value="${l.imageUrl || ''}" maxlength="500" placeholder="https://..."><small>Optional. Must be an https image link, such as the photo URL from your eBay listing.</small></label>
  <label>Description ${err('description')}<textarea name="description" rows="5" maxlength="2000">${l.description || ''}</textarea></label>
  <p class="actions"><button class="btn" type="submit">${ctx.id ? 'Save changes' : 'Create listing'}</button> <a class="btn ghost" href="/admin/listings">Cancel</a></p>
</form>`);
}

function listingImport(ctx) {
  return layout(ctx, 'Import listings', html`
<h1>Import from eBay links</h1>
<p>Paste one eBay item link per line (up to ${ctx.max}). The site looks up the title, price, photo and condition for each. Anything eBay will not look up is skipped, and you can add it by hand instead.</p>
<form method="post" action="/admin/listings/import" class="form stack">
  ${csrfField(ctx)}
  <label>eBay links<textarea name="links" rows="8" placeholder="https://www.ebay.com/itm/123456789012">${ctx.links || ''}</textarea></label>
  <label>Type for these items<select name="category"><option value="console">Console</option><option value="pc">PC</option><option value="other">Other</option></select></label>
  <p class="actions"><button class="btn" type="submit">Import</button> <a class="btn ghost" href="/admin/listings">Cancel</a></p>
</form>
${ctx.results ? html`<h2>Results</h2><ul class="notifs">${ctx.results.map(r => html`<li class="${r.ok ? '' : 'unread'}"><a href="${r.ok ? '/admin/listings' : '#'}"><strong>${r.ok ? 'Added' : 'Skipped'}</strong><span>${r.message}</span></a></li>`)}</ul>` : ''}`);
}


const fmtDay = v => (v ? fmtDate(v).split(',').slice(0, 2).join(',') : '');
function shipRow(ctx, s) {
  const url = shipping.trackUrl(s.carrier, s.trackingNumber);
  return html`<tr>
    <td><strong>${s.label || '(no label)'}</strong><br><small>${shipping.CARRIERS[s.carrier] || 'Other'} &middot; <a href="${url}" target="_blank" rel="noopener noreferrer">${s.trackingNumber}</a>${s.source === 'ebay' ? ' (from eBay)' : ''}</small></td>
    <td><span class="pill ${s.status}">${shipping.STATUS[s.status]}</span>${s.expectedDate ? html`<br><small>Expected ${s.expectedDate}</small>` : ''}${s.deliveredAt ? html`<br><small>${fmtDay(s.deliveredAt)}</small>` : ''}</td>
    <td class="row-actions">
      <form method="post" action="/admin/shipments/${s.id}">${csrfField(ctx)}
        <select name="status" aria-label="Status">${Object.entries(shipping.STATUS).map(([k, v]) => html`<option value="${k}" ${s.status === k ? raw('selected') : ''}>${v}</option>`)}</select>
        <button class="btn ghost">Update</button></form>
      <form method="post" action="/admin/shipments/${s.id}/delete" data-confirm="Remove this package?">${csrfField(ctx)}<button class="linkbtn danger">Remove</button></form>
    </td></tr>`;
}
const shipTable = (ctx, rows, empty) => rows.length
  ? html`<div class="tablewrap"><table><thead><tr><th>Package</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows.map(s => shipRow(ctx, s))}</tbody></table></div>`
  : html`<p class="empty">${empty}</p>`;

function shipments(ctx) {
  const f = ctx.form || {}, err = k => ctx.errors && ctx.errors[k] ? html`<span class="field-error">${ctx.errors[k]}</span>` : '';
  const carriers = html`<option value="auto">Detect automatically</option>${Object.entries(shipping.CARRIERS).map(([k, v]) => html`<option value="${k}" ${f.carrier === k ? raw('selected') : ''}>${v}</option>`)}`;
  return layout(ctx, 'Shipments', html`
<h1>Shipments</h1>
<p class="meta">Track packages you send to buyers and parts you are waiting on. Click a tracking number to open the carrier's page. Shipped eBay orders appear here on their own; everything else you add by hand.</p>

<h2>Needs shipping <small>(${ctx.awaiting.length})</small></h2>
${ctx.awaiting.length ? html`<div class="tablewrap"><table><thead><tr><th>Order</th><th>Add tracking</th></tr></thead><tbody>${ctx.awaiting.map(o => html`<tr>
  <td><strong>${o.items.map(i => i.title).join(', ').slice(0, 120)}</strong><br><small>${o.buyer || 'buyer'} &middot; ordered ${fmtDay(o.orderedAt)} &middot; order ${o.ebayOrderId}</small></td>
  <td><form method="post" action="/admin/shipments" class="inline-form">${csrfField(ctx)}
    <input type="hidden" name="direction" value="outgoing"><input type="hidden" name="status" value="shipped">
    <input type="hidden" name="ebayOrderId" value="${o.ebayOrderId}"><input type="hidden" name="label" value="${o.items.map(i => i.title).join(', ').slice(0, 100)}">
    <input name="trackingNumber" placeholder="Tracking number" aria-label="Tracking number" required>
    <select name="carrier" aria-label="Carrier"><option value="auto">Auto</option>${Object.entries(shipping.CARRIERS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
    <button class="btn">Save</button></form></td></tr>`)}</tbody></table></div>`
  : html`<p class="empty">Nothing waiting. Paid eBay orders without tracking show up here.</p>`}

<h2>Outgoing <small>(${ctx.outgoing.length})</small></h2>
${shipTable(ctx, ctx.outgoing, 'No outgoing packages in transit.')}
<h2>Incoming <small>(${ctx.incoming.length})</small></h2>
${shipTable(ctx, ctx.incoming, 'No incoming packages. Add one below when you order parts.')}

<h2>Paste a shipping email</h2>
<p class="meta">Order from Amazon, Walmart, another eBay seller, anywhere? Copy the shipping confirmation email or the order page and paste it here. Tracking numbers are picked out automatically (UPS, USPS, Amazon, FedEx Ground).</p>
<form method="post" action="/admin/shipments/paste" class="form stack narrow">
  ${csrfField(ctx)}
  <label>Pasted text<textarea name="text" rows="5" required></textarea></label>
  <label>What is it? <small>Optional, for example "Amazon: PSU".</small><input name="label" maxlength="100"></label>
  <p class="actions"><button class="btn" type="submit">Find tracking numbers</button></p>
</form>

<h2>Add a package</h2>
<form method="post" action="/admin/shipments" class="form stack narrow">
  ${csrfField(ctx)}
  <div class="two">
    <label>Direction<select name="direction"><option value="incoming" ${f.direction !== 'outgoing' ? raw('selected') : ''}>Incoming (I am waiting for it)</option><option value="outgoing" ${f.direction === 'outgoing' ? raw('selected') : ''}>Outgoing (I sent it)</option></select></label>
    <label>Carrier<select name="carrier">${carriers}</select></label>
  </div>
  <label>Tracking number ${err('trackingNumber')}<input name="trackingNumber" value="${f.trackingNumber || ''}" maxlength="60" required></label>
  <label>What is it? <small>Optional, for example "RAM from Amazon".</small><input name="label" value="${f.label || ''}" maxlength="100"></label>
  <label>Expected delivery <small>Optional.</small><input name="expectedDate" type="date" value="${f.expectedDate || ''}"></label>
  <p class="actions"><button class="btn" type="submit">Add package</button></p>
</form>

<h2>Recently delivered</h2>
${ctx.delivered.length ? html`<div class="tablewrap"><table><thead><tr><th>Package</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${ctx.delivered.map(s => shipRow(ctx, s))}</tbody></table></div>` : html`<p class="empty">Nothing delivered yet.</p>`}`);
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
function analytics(ctx) {
  const { traffic: t, cmp, rows } = ctx;
  return layout(ctx, 'Analytics', html`
<h1>Analytics</h1>
<p class="meta">Last 7 days. Views count visits to an item page; clicks count taps on Buy on eBay. Visitors are counted without storing IP addresses.</p>
<div class="stats">
  <div><strong>${t.views}</strong> item views <small>${cmp.views} vs last week</small></div>
  <div><strong>${t.visitors}</strong> unique visitors <small>${cmp.visitors}</small></div>
  <div><strong>${t.clicks}</strong> clicks to eBay <small>${cmp.clicks}</small></div>
  <div><strong>${ctx.sales.count}</strong> eBay sales <small>${ctx.sales.known ? money(ctx.sales.revenue) : 'eBay not connected'}</small></div>
</div>
<h2>By item</h2>
${rows.length ? html`<div class="tablewrap"><table><thead><tr><th>Item</th><th>Views</th><th>Visitors</th><th>eBay clicks</th><th>Click rate</th></tr></thead><tbody>
${rows.map(r => html`<tr><td>${r.title}</td><td>${r.views}</td><td>${r.visitors}</td><td>${r.clicks}</td><td>${pct(r.clicks, r.views)}</td></tr>`)}
</tbody></table></div>` : html`<p class="empty">No item views yet. They appear here as people browse your listings.</p>`}
<h2>Weekly report</h2>
<p>Sent automatically every Monday morning to ${ctx.reportTargets}.</p>
<p class="actions">${post(ctx, '/admin/analytics/send-report', 'Send this week\u2019s report now', 'btn')}</p>`);
}

function integrations(ctx) {
  const when = v => (v ? fmtDate(v) : 'never');
  const e = ctx.ebay;
  return layout(ctx, 'Integrations', html`
<h1>Integrations</h1>

<h2>Discord</h2>
<p>${ctx.discord.configured
  ? html`Connected. Alerts go to Discord for eBay sales, items getting lots of views, contact messages, problems, and the weekly report.`
  : html`Not set up. Create a webhook in Discord (channel settings, Integrations, Webhooks) and set <code>DISCORD_WEBHOOK_URL</code> in Netlify.`}</p>
${ctx.discord.configured ? html`<p class="actions">${post(ctx, '/admin/integrations/discord-test', 'Send a test message')}</p>` : ''}

<h2>Email</h2>
<p>${ctx.mailConfigured ? 'Connected. Contact messages and the weekly report are also emailed to you.' : html`Not set up. Add <code>SMTP_HOST</code> and <code>CONTACT_TO</code> (see README) to also get messages and reports by email.`}</p>

<h2>eBay</h2>
${!e.configured ? html`<p>Not set up. Add <code>EBAY_CLIENT_ID</code>, <code>EBAY_CLIENT_SECRET</code> and <code>EBAY_RUNAME</code> in Netlify (see the README, step 6).</p>` : html`
<p>${e.connected ? html`Connected since ${when(e.connectedAt)}. Access expires ${when(e.refreshExpires)}; reconnect before then.` : 'Not connected yet. Connecting gives the site read-only access to your orders so it can tell you when something sells.'}</p>
${e.lastSync ? html`<p class="meta">Last sync ${when(e.lastSync.at)}: ${e.lastSync.orders} orders checked${e.lastSync.baseline ? ' (first run, no alerts sent)' : ''}.</p>` : ''}
${e.lastError ? html`<p class="notice bad">Last error ${when(e.lastError.at)}: ${e.lastError.message}</p>` : ''}
<p class="actions"><a class="btn ${e.connected ? 'ghost' : ''}" href="/admin/ebay/connect">${e.connected ? 'Reconnect eBay' : 'Connect eBay'}</a>
${e.connected ? post(ctx, '/admin/ebay/sync', 'Sync orders now') : ''}
${e.connected ? post(ctx, '/admin/ebay/disconnect', 'Disconnect', 'btn ghost', 'Disconnect eBay? Sales will stop being tracked.') : ''}</p>`}
<p class="meta">eBay settings you will be asked for: sign-in redirect <code>${ctx.urls.callback}</code> and account-deletion endpoint <code>${ctx.urls.deletion}</code>.</p>

<h2>Scheduled jobs</h2>
<ul>
  <li>Every 15 minutes (eBay sync and hot-item check): last ran ${when(ctx.cron.sync && ctx.cron.sync.at)}</li>
  <li>Mondays (weekly report): last ran ${when(ctx.cron.weekly && ctx.cron.weekly.at)}</li>
</ul>
<p class="meta">A "hot item" alert fires when one item gets ${ctx.hot.views}+ unique visitors or ${ctx.hot.clicks}+ eBay clicks within 24 hours. Change it with <code>HOT_VIEWS</code> and <code>HOT_CLICKS</code>.</p>`);
}

function messages(ctx) {
  if (!ctx.items.length) return layout(ctx, 'Messages', html`<h1>Messages</h1><p class="empty">No messages yet. Contact form submissions land here.</p>`);
  return layout(ctx, 'Messages', html`
<h1>Messages</h1>
<ul class="notifs">${ctx.items.map(m => html`<li class="${m.read ? '' : 'unread'}"><a href="/admin/messages/${m.id}">
  <strong>${m.name}</strong><span>${TOPICS[m.topic] || 'Other'}: ${m.message.slice(0, 110)}${m.message.length > 110 ? '...' : ''}</span><time>${fmtDate(m.createdAt)}</time></a></li>`)}</ul>`);
}

function messageView(ctx) {
  const m = ctx.msg;
  const label = { sent: 'sent', not_configured: 'not set up', failed: 'failed', pending: 'pending' };
  const subject = encodeURIComponent('Re: your message to Mile High Retro + PC');
  return layout(ctx, 'Message', html`
<p><a href="/admin/messages">Back to messages</a></p>
<h1>${m.name}</h1>
<p class="meta"><a href="mailto:${m.email}">${m.email}</a> &middot; ${TOPICS[m.topic] || 'Other'} &middot; ${fmtDate(m.createdAt)}<br>
Email: ${label[m.emailStatus] || m.emailStatus}${m.emailError ? html` (${m.emailError})` : ''} &middot; Discord: ${label[m.discordStatus] || m.discordStatus}</p>
<div class="msgbody">${m.message}</div>
<p class="actions"><a class="btn" href="mailto:${m.email}?subject=${raw(subject)}">Reply by email</a>
<form method="post" action="/admin/messages/${m.id}/delete" data-confirm="Delete this message?">${csrfField(ctx)}<button class="btn ghost">Delete</button></form></p>`);
}

function account(ctx) {
  return layout(ctx, 'Account', html`
<h1>Account</h1>
${ctx.error ? html`<p class="notice bad" role="alert">${ctx.error}</p>` : ''}
<form method="post" action="/admin/account" class="form stack narrow">
  ${csrfField(ctx)}
  <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
  <label>New password <small>At least 10 characters. Changing it signs out other devices.</small><input name="next" type="password" autocomplete="new-password" minlength="10" required></label>
  <button class="btn" type="submit">Change password</button>
</form>`);
}

module.exports = { layout, login, dashboard, notifications, listings, listingForm, listingImport, shipments, analytics, integrations, messages, messageView, account };