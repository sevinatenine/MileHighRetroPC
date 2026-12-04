'use strict';
const { html, raw, money, fmtDate, esc } = require('./html');
const { TOPICS } = require('./views-public');

const csrfField = ctx => html`<input type="hidden" name="_csrf" value="${ctx.csrf}">`;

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
      ${link('/admin/messages', 'Messages', 'messages')}
      ${link('/admin/notifications', 'Notifications', 'notifications')}
      ${link('/admin/account', 'Account', 'account')}
    </nav>
    <a class="viewsite" href="/" target="_blank" rel="noopener">View site</a>
    <form method="post" action="/admin/logout">${csrfField(ctx)}<button class="linkbtn">Log out</button></form>
  </aside>
  <main class="content" id="main">
    ${ctx.flash ? html`<p class="notice ok" role="status">${ctx.flash}</p>` : ''}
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

function dashboard(ctx) {
  const { stats, recent, mailConfigured } = ctx;
  return layout(ctx, 'Dashboard', html`
<h1>Dashboard</h1>
${mailConfigured ? '' : html`<p class="notice bad">Email is not set up, so contact messages only appear here. Add SMTP settings to <code>.env</code> and restart to get them in your inbox too.</p>`}
<div class="stats">
  <a href="/admin/messages"><strong>${stats.unreadMessages}</strong> unread messages</a>
  <a href="/admin/listings"><strong>${stats.activeListings}</strong> active listings</a>
  <a href="/admin/listings"><strong>${stats.soldListings}</strong> sold</a>
</div>
<h2>Recent notifications</h2>
${notifList(recent)}
<p class="actions"><a class="btn" href="/admin/listings/new">New listing</a></p>`);
}

function notifList(items) {
  if (!items.length) return html`<p class="empty">Nothing yet. New messages and email problems show up here.</p>`;
  return html`<ul class="notifs">${items.map(n => html`<li class="${n.read ? '' : 'unread'}">
    <a href="/admin/notifications/${n.id}/open"><strong>${n.title}</strong><span>${n.body}</span><time>${fmtDate(n.createdAt)}</time></a></li>`)}</ul>`;
}

function notifications(ctx) {
  return layout(ctx, 'Notifications', html`
<h1>Notifications</h1>
<form method="post" action="/admin/notifications/read-all">${csrfField(ctx)}<button class="btn ghost">Mark all as read</button></form>
${notifList(ctx.items)}`);
}

const STATUS = { active: 'Active', sold: 'Sold', hidden: 'Hidden' };
const CATEGORY = { console: 'Console', pc: 'PC', other: 'Other' };

function listings(ctx) {
  const rows = ctx.items.map(l => html`<tr>
    <td><strong>${l.title}</strong><br><small>${[l.platform, l.condition].filter(Boolean).join(', ')}</small></td>
    <td>${CATEGORY[l.category]}</td>
    <td>${l.price != null ? money(l.price) : 'none'}</td>
    <td><span class="pill ${l.status}">${STATUS[l.status]}</span></td>
    <td><a href="${l.ebayUrl}" target="_blank" rel="noopener noreferrer">eBay</a></td>
    <td class="row-actions"><a href="/admin/listings/${l.id}/edit">Edit</a>
      <form method="post" action="/admin/listings/${l.id}/delete" data-confirm="Delete this listing?">${csrfField(ctx)}<button class="linkbtn danger">Delete</button></form></td>
  </tr>`);
  return layout(ctx, 'Listings', html`
<h1>Listings</h1>
<p class="actions"><a class="btn" href="/admin/listings/new">New listing</a></p>
${ctx.items.length ? html`<div class="tablewrap"><table><thead><tr><th>Item</th><th>Type</th><th>Price</th><th>Status</th><th>Link</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
  : html`<p class="empty">No listings yet. Create one with an eBay link and it shows up on the site right away.</p>`}`);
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
  <label>Title ${err('title')}<input name="title" value="${l.title || ''}" maxlength="120" required></label>
  <label>eBay link ${err('ebayUrl')}<input name="ebayUrl" type="url" value="${l.ebayUrl || ''}" maxlength="500" placeholder="https://www.ebay.com/itm/..." required>
    <small>Visitors who click Buy on eBay go here.</small></label>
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

function messages(ctx) {
  if (!ctx.items.length) return layout(ctx, 'Messages', html`<h1>Messages</h1><p class="empty">No messages yet. Contact form submissions land here.</p>`);
  return layout(ctx, 'Messages', html`
<h1>Messages</h1>
<ul class="notifs">${ctx.items.map(m => html`<li class="${m.read ? '' : 'unread'}"><a href="/admin/messages/${m.id}">
  <strong>${m.name}</strong><span>${TOPICS[m.topic] || 'Other'}: ${m.message.slice(0, 110)}${m.message.length > 110 ? '...' : ''}</span><time>${fmtDate(m.createdAt)}</time></a></li>`)}</ul>`);
}

function messageView(ctx) {
  const m = ctx.msg;
  const mailNote = { sent: 'Emailed to you', not_configured: 'Email not configured', failed: 'Email failed', pending: 'Email pending' }[m.emailStatus] || m.emailStatus;
  const subject = encodeURIComponent('Re: your message to Mile High Retro + PC');
  return layout(ctx, 'Message', html`
<p><a href="/admin/messages">Back to messages</a></p>
<h1>${m.name}</h1>
<p class="meta"><a href="mailto:${m.email}">${m.email}</a> &middot; ${TOPICS[m.topic] || 'Other'} &middot; ${fmtDate(m.createdAt)} &middot; ${mailNote}${m.emailError ? html` (${m.emailError})` : ''}</p>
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
  <label>New password <small>At least 10 characters.</small><input name="next" type="password" autocomplete="new-password" minlength="10" required></label>
  <button class="btn" type="submit">Change password</button>
</form>`);
}

module.exports = { layout, login, dashboard, notifications, listings, listingForm, messages, messageView, account };
