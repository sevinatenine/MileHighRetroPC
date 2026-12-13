'use strict';
const path = require('path');
const express = require('express');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');
const discord = require('./discord');
const ebay = require('./ebay');
const report = require('./report');
const shipping = require('./shipping');
const { isEbayUrl, isHttpsUrl, ebayItemId } = require('./html');
const pub = require('./views-public');
const adm = require('./views-admin');

// ---------- helpers ----------
const line = (s, max) => String(s ?? '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, max);
const clean = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); // Express 4 needs async errors forwarded
const send = (res, body, status = 200) => res.status(status).type('html').send(body);
const flashUrl = (to, msg, key = 'ok') => `${to}?${key}=${encodeURIComponent(msg)}`;
const baseUrl = req => (process.env.SITE_URL ? String(process.env.SITE_URL).replace(/\/+$/, '') : `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers.host}`);
const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r({ timedOut: true }), ms))]);
const safe = async (fn, fallback) => { try { return await fn(); } catch (e) { console.error(e); return fallback; } };

// Turns the most common first-deploy mistakes into a plain-English hint (never includes secrets).
function setupHint(err) {
  const m = String((err && err.message) || ''), c = String((err && err.code) || '');
  let h = '';
  if (/Missing environment variable/.test(m)) h = `${m.replace('Missing environment variable: ', '').replace(/\.$/, '')} is not visible to the running function. Check the exact spelling in Netlify > Site configuration > Environment variables, make sure it applies to the Production deploy context, then trigger a new deploy.`;
  else if (/SESSION_SECRET/.test(m)) h = 'SESSION_SECRET is not set (needs 32+ random characters) in Netlify environment variables. Add it, then redeploy.';
  else if (/Invalid API key|JWT|invalid.*key/i.test(m)) h = 'Supabase rejected the key. Use the service_role key (Project Settings > API), not the anon key.';
  else if (c === 'PGRST205' || c === '42P01' || /schema cache|does not exist|Could not find the table/i.test(m)) h = 'The database tables are missing. Run supabase/schema.sql in the Supabase SQL Editor.';
  else if (c === 'PGRST202' || /Could not find the function/i.test(m)) h = 'A database function is missing. Re-run supabase/schema.sql in the Supabase SQL Editor.';
  else if (/fetch failed|ENOTFOUND|ECONNREFUSED|Invalid URL/i.test(m)) h = 'Could not reach Supabase. Check that SUPABASE_URL looks like https://YOURPROJECT.supabase.co.';
  return h ? `\n\nSetup hint: ${h}` : '\n\n(Details are in Netlify > Logs > Functions > server.)';
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' https: data:; style-src 'self' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'");
    next();
  });
  // On Netlify the CDN serves /public directly; this is only for running the app outside Netlify.
  if (!process.env.NETLIFY) app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.json({ limit: '50kb' })); // eBay account-deletion notices arrive as JSON

  const activeListings = category => db.listings({ status: 'active', category });

  // ---------- public pages ----------
  app.get('/', ah(async (req, res) => send(res, pub.home({ path: '/', latest: await db.listings({ status: 'active', limit: 4 }) }))));

  app.get('/consoles', ah(async (req, res) => {
    const all = await activeListings('console');
    const platforms = [...new Set(all.map(l => l.platform).filter(Boolean))].sort();
    const platform = platforms.includes(req.query.platform) ? req.query.platform : '';
    send(res, pub.consoles({ path: '/consoles', platforms, platform, items: platform ? all.filter(l => l.platform === platform) : all }));
  }));
  app.get('/pc-building', ah(async (req, res) => send(res, pub.pcBuilding({ path: '/pc-building', items: await activeListings('pc') }))));
  app.get('/repair', (req, res) => send(res, pub.repair({ path: '/repair' })));
  app.get('/about', (req, res) => send(res, pub.about({ path: '/about' })));

  // Item page: this is where views are counted.
  app.get('/listing/:id', ah(async (req, res) => {
    const item = await db.listing(req.params.id);
    if (!item || item.status === 'hidden') return send(res, pub.notFound({ path: '' }), 404);
    if (!auth.isBot(req)) await safe(() => db.recordEvent(item.id, 'view', auth.visitorHash(req)));
    send(res, pub.listingPage({ path: '', item, baseUrl: baseUrl(req) }));
  }));

  // "Buy on eBay" goes through here so click-throughs are counted, then forwards to eBay.
  app.get('/go/:id', ah(async (req, res) => {
    const item = await db.listing(req.params.id);
    if (!item || item.status === 'hidden' || !isEbayUrl(item.ebayUrl)) return res.redirect(302, '/');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    if (!auth.isBot(req)) await safe(() => db.recordEvent(item.id, 'click', auth.visitorHash(req)));
    res.redirect(302, item.ebayUrl);
  }));

  app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nDisallow: /admin\nDisallow: /go/\nSitemap: ${baseUrl(req)}/sitemap.xml\n`));
  app.get('/sitemap.xml', ah(async (req, res) => {
    const b = baseUrl(req);
    const urls = ['/', '/consoles', '/pc-building', '/repair', '/about', '/contact'].map(p => `${b}${p}`);
    for (const l of await db.listings({ status: 'active' })) urls.push(`${b}/listing/${l.id}`);
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  }));

  app.get('/contact', ah(async (req, res) => {
    const topic = pub.TOPICS[req.query.topic] ? req.query.topic : 'other';
    const form = { topic };
    if (req.query.item) { // arrived from an item page: pre-fill what they are asking about
      const it = await db.listing(String(req.query.item));
      if (it && it.status !== 'hidden') { form.topic = it.category === 'pc' ? 'pc' : 'console'; form.message = `Question about: ${it.title}\n\n`; }
    }
    send(res, pub.contact({ path: '/contact', sent: req.query.sent === '1', form }));
  }));

  app.post('/contact', ah(async (req, res) => {
    const b = req.body || {};
    if (b.website) return res.redirect(303, '/contact?sent=1'); // honeypot: pretend success to bots
    const form = {
      name: line(b.name, 100), email: line(b.email, 200),
      topic: pub.TOPICS[b.topic] ? b.topic : 'other', message: clean(b.message, 5000),
    };
    const errors = {};
    if (!form.name) errors.name = 'Enter your name.';
    if (!EMAIL.test(form.email)) errors.email = 'Enter an email address we can reply to.';
    if (form.message.length < 5) errors.message = 'Write a short message so we know how to help.';
    if (Object.keys(errors).length) return send(res, pub.contact({ path: '/contact', form, errors }), 400);
    if (!(await db.rateLimit('contact:' + auth.clientIp(req), 5, 60 * 60 * 1000))) {
      return send(res, pub.contact({ path: '/contact', form, error: 'Too many messages from this connection. Try again in an hour.' }), 429);
    }

    const msg = await db.createMessage(form);
    const label = pub.TOPICS[msg.topic];
    await safe(() => db.notify('message', `New message from ${msg.name}`, `${label}: ${msg.message.slice(0, 80)}`, `/admin/messages/${msg.id}`));

    // Serverless functions are frozen once the response is sent, so deliver email + Discord BEFORE redirecting (in parallel, capped).
    const [mailRes, dRes] = await Promise.all([
      withTimeout(mail.sendContactEmail(msg, label), 8000),
      withTimeout(discord.send('messages', {
        embeds: [discord.embed({
          kind: 'message', title: `✉️ ${label}: ${msg.name}`, description: msg.message.slice(0, 1500),
          fields: [{ name: 'Reply to', value: msg.email, inline: true }],
          url: process.env.SITE_URL ? `${baseUrl(req)}/admin/messages/${msg.id}` : undefined,
        })],
      }), 8000),
    ]);
    const emailStatus = mailRes.timedOut ? 'failed' : mailRes.status;
    const discordStatus = dRes.timedOut ? 'failed' : (dRes.ok ? 'sent' : (dRes.error === 'not_configured' ? 'not_configured' : 'failed'));
    await safe(() => db.updateMessage(msg.id, { emailStatus, emailError: mailRes.timedOut ? 'Timed out.' : (mailRes.error || null), discordStatus }));
    if (emailStatus === 'failed' && discordStatus !== 'sent') {
      await safe(() => db.notify('email_failed', 'Message notifications failed', `Message from ${msg.name} is saved here, but the email and Discord alerts did not send.`, `/admin/messages/${msg.id}`));
    }
    res.redirect(303, '/contact?sent=1');
  }));

  // eBay "marketplace account deletion" endpoint (required for production eBay keys).
  app.get('/ebay/account-deletion', (req, res) => {
    const code = String(req.query.challenge_code || '');
    if (!code || !process.env.EBAY_VERIFICATION_TOKEN) return res.status(400).json({ error: 'not configured' });
    res.json({ challengeResponse: ebay.deletionChallenge(code) });
  });
  app.post('/ebay/account-deletion', ah(async (req, res) => {
    const username = req.body && req.body.notification && req.body.notification.data && req.body.notification.data.username;
    if (username) await safe(() => db.anonymizeBuyer(String(username)));
    res.status(200).end();
  }));

  // ---------- admin auth ----------
  app.use('/admin', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  app.get('/admin/login', (req, res) => auth.getSession(req) ? res.redirect('/admin') : send(res, adm.login({})));
  app.post('/admin/login', ah(async (req, res) => {
    if (!(await db.rateLimit('login:' + auth.clientIp(req), 8, 15 * 60 * 1000))) return send(res, adm.login({ error: 'Too many attempts. Wait 15 minutes.' }), 429);
    // First deploy: create the admin from ADMIN_USER / ADMIN_PASSWORD if there is none yet.
    if ((await db.adminCount()) === 0 && process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length >= 10) {
      await db.createAdmin(line(process.env.ADMIN_USER || 'admin', 60), auth.hashPassword(process.env.ADMIN_PASSWORD));
    }
    const a = await db.adminByUsername(line(req.body.username, 60));
    if (!a || !auth.verifyPassword(String(req.body.password || ''), a.password_hash)) return send(res, adm.login({ error: 'Wrong username or password.' }), 401);
    auth.createSession(res, a);
    res.redirect(303, '/admin');
  }));

  const admin = express.Router();
  admin.use(ah(async (req, res, next) => {
    const s = auth.getSession(req);
    if (!s) return res.redirect('/admin/login');
    const a = await db.adminById(s.adminId);
    if (!a || auth.pwVersion(a.password_hash) !== s.pwv) { auth.destroySession(res); return res.redirect('/admin/login'); }
    if (req.method === 'POST' && !auth.checkCsrf(req, s)) return res.status(403).send('Invalid form token. Go back, refresh, and try again.');
    req.sess = s; req.admin = a;
    req.ctx = async (active, extra = {}) => ({
      active, csrf: s.csrf, counts: await safe(() => db.counts(), { messages: 0, notifications: 0 }),
      flash: line(req.query.ok, 140), flashBad: line(req.query.bad, 200), ...extra,
    });
    next();
  }));
  app.use('/admin', admin);

  admin.post('/logout', (req, res) => { auth.destroySession(res); res.redirect(303, '/admin/login'); });

  admin.get('/', ah(async (req, res) => {
    const week = db.ago(7 * db.DAY);
    const [counts, traffic, lc, recent, eb, toShip, ships] = await Promise.all([db.counts(), db.siteTraffic(week), db.listingCounts(), db.notifications(8), ebay.status(), db.ordersAwaitingShipment(), db.shipments()]);
    const warnings = [];
    if (!discord.configured()) warnings.push({ text: 'Discord alerts are not set up.', href: '/admin/integrations', label: 'Set up' });
    if (!mail.configured()) warnings.push({ text: 'Email is not set up, so contact messages only appear here and in Discord.', href: '/admin/integrations', label: 'Details' });
    if (eb.configured && !eb.connected) warnings.push({ text: 'eBay is not connected, so sales are not being tracked.', href: '/admin/integrations', label: 'Connect' });
    if (eb.lastError) warnings.push({ text: `eBay sync problem: ${eb.lastError.message}`, href: '/admin/integrations', label: 'Fix' });
    send(res, adm.dashboard(await req.ctx('dashboard', {
      warnings, recent,
      stats: { unreadMessages: counts.messages, activeListings: lc.active, soldListings: lc.sold, views7: traffic.views, clicks7: traffic.clicks,
        toShip: toShip.length, incoming: ships.filter(x => x.direction === 'incoming' && x.status !== 'delivered').length },
    })));
  }));

  admin.get('/api/unread', ah(async (req, res) => {
    const [c, latest] = await Promise.all([db.counts(), db.latestUnreadNotification()]);
    res.json({ ...c, latest: latest ? { title: latest.title, body: latest.body } : null });
  }));

  // ---------- admin: listings ----------
  function parseListing(b) {
    const errors = {};
    const l = {
      title: line(b.title, 120),
      category: ['console', 'pc', 'other'].includes(b.category) ? b.category : 'console',
      platform: line(b.platform, 60), condition: line(b.condition, 40),
      description: clean(b.description, 2000),
      imageUrl: line(b.imageUrl, 500), ebayUrl: line(b.ebayUrl, 500),
      status: ['active', 'sold', 'hidden'].includes(b.status) ? b.status : 'active',
      price: null,
    };
    if (!l.title) errors.title = 'Enter a title.';
    if (!isEbayUrl(l.ebayUrl)) errors.ebayUrl = 'Enter a full https link to an eBay page, like https://www.ebay.com/itm/123456789012.';
    else l.ebayItemId = ebayItemId(l.ebayUrl);
    if (l.imageUrl && !isHttpsUrl(l.imageUrl)) errors.imageUrl = 'Photo links must start with https://.';
    const p = String(b.price ?? '').replace(/[$,\s]/g, '');
    if (p !== '') {
      if (!/^\d{1,7}(\.\d{1,2})?$/.test(p)) errors.price = 'Enter a price like 149.99, or leave it blank.';
      else l.price = Math.round(parseFloat(p) * 100) / 100;
    }
    return { l, errors };
  }
  const dupMessage = 'That eBay item is already listed on the site.';
  const formCtx = async (req, extra) => req.ctx('listings', { platforms: await db.platforms(), ...extra });

  admin.get('/listings', ah(async (req, res) => {
    const [items, stats] = await Promise.all([db.listings(), db.listingStats(db.ago(7 * db.DAY))]);
    const m = {}; for (const s of stats) m[s.listing_id] = { views: Number(s.views), clicks: Number(s.clicks) };
    send(res, adm.listings(await req.ctx('listings', { items, stats: m })));
  }));
  admin.get('/listings/new', ah(async (req, res) => send(res, adm.listingForm(await formCtx(req)))));

  // "Fill from eBay link": re-renders the form with blanks filled in from eBay.
  admin.post('/listings/autofill', ah(async (req, res) => {
    const { l } = parseListing(req.body);
    const id = db.isId(req.body._id) ? req.body._id : undefined;
    const form = { ...l, price: req.body.price };
    const r = await ebay.lookupItem(l.ebayUrl);
    if (r.error) return send(res, adm.listingForm(await formCtx(req, { id, form, errors: { ebayUrl: r.error } })));
    const it = r.item;
    if (!form.title) form.title = line(it.title, 120);
    if (!form.price && it.price != null) form.price = it.price;
    if (!form.imageUrl && isHttpsUrl(it.imageUrl)) form.imageUrl = it.imageUrl;
    if (!form.condition) form.condition = line(it.condition, 40);
    if (!form.description) form.description = clean(it.description, 2000);
    send(res, adm.listingForm(await formCtx(req, { id, form })));
  }));

  admin.get('/listings/import', ah(async (req, res) => send(res, adm.listingImport(await req.ctx('listings', { max: 10 })))));
  admin.post('/listings/import', ah(async (req, res) => {
    const MAX = 10; // keeps a run inside the function time limit
    const urls = [...new Set(String(req.body.links || '').split(/\s+/).map(s => s.trim()).filter(Boolean))];
    const category = ['console', 'pc', 'other'].includes(req.body.category) ? req.body.category : 'console';
    const results = [];
    for (const url of urls.slice(0, MAX)) {
      if (!isEbayUrl(url)) { results.push({ ok: false, message: `${url}: not an eBay link.` }); continue; }
      const itemId = ebayItemId(url);
      if (itemId && await db.listingByEbayItem(itemId)) { results.push({ ok: false, message: `${url}: already listed.` }); continue; }
      const r = await ebay.lookupItem(url);
      if (r.error) { results.push({ ok: false, message: `${url}: ${r.error}` }); continue; }
      const it = r.item;
      try {
        const created = await db.createListing({
          title: line(it.title, 120) || 'eBay item', category, platform: '', condition: line(it.condition, 40),
          description: clean(it.description, 2000), imageUrl: isHttpsUrl(it.imageUrl) ? it.imageUrl : '',
          ebayUrl: url, ebayItemId: itemId, status: 'active', price: it.price,
        });
        results.push({ ok: true, message: created.title });
      } catch (e) { results.push({ ok: false, message: `${url}: ${e.code === '23505' ? dupMessage : e.message}` }); }
    }
    if (urls.length > MAX) results.push({ ok: false, message: `${urls.length - MAX} more link(s) were not processed. Run the import again for those.` });
    send(res, adm.listingImport(await req.ctx('listings', { max: MAX, results, links: results.some(r => !r.ok) ? urls.join('\n') : '' })));
  }));

  admin.post('/listings', ah(async (req, res) => {
    const { l, errors } = parseListing(req.body);
    const bad = async e => send(res, adm.listingForm(await formCtx(req, { form: { ...l, price: req.body.price }, errors: e })), 400);
    if (Object.keys(errors).length) return bad(errors);
    try { await db.createListing({ ...l, soldAt: l.status === 'sold' ? new Date().toISOString() : null }); }
    catch (e) { if (e.code === '23505') return bad({ ebayUrl: dupMessage }); throw e; }
    res.redirect(303, flashUrl('/admin/listings', 'Listing created.'));
  }));
  admin.get('/listings/:id/edit', ah(async (req, res) => {
    const l = await db.listing(req.params.id);
    if (!l) return res.redirect('/admin/listings');
    send(res, adm.listingForm(await formCtx(req, { id: l.id, form: l })));
  }));
  admin.post('/listings/:id', ah(async (req, res) => {
    const existing = await db.listing(req.params.id);
    if (!existing) return res.redirect('/admin/listings');
    const { l, errors } = parseListing(req.body);
    const bad = async e => send(res, adm.listingForm(await formCtx(req, { id: existing.id, form: { ...l, price: req.body.price }, errors: e })), 400);
    if (Object.keys(errors).length) return bad(errors);
    l.soldAt = l.status === 'sold' ? (existing.soldAt || new Date().toISOString()) : null;
    try { await db.updateListing(existing.id, l); }
    catch (e) { if (e.code === '23505') return bad({ ebayUrl: dupMessage }); throw e; }
    res.redirect(303, flashUrl('/admin/listings', 'Listing saved.'));
  }));
  admin.post('/listings/:id/delete', ah(async (req, res) => {
    if (db.isId(req.params.id)) await db.deleteListing(req.params.id);
    res.redirect(303, flashUrl('/admin/listings', 'Listing deleted.'));
  }));

  // ---------- admin: shipments ----------
  const STATUSES = Object.keys(shipping.STATUS);
  function parseShipment(b) {
    const errors = {};
    const number = shipping.cleanNumber(b.trackingNumber);
    if (!shipping.validNumber(number)) errors.trackingNumber = 'Enter the tracking number (letters and digits, at least 6 characters).';
    const direction = b.direction === 'outgoing' ? 'outgoing' : 'incoming';
    const carrier = shipping.CARRIERS[b.carrier] ? b.carrier : shipping.detectCarrier(number);
    const status = STATUSES.includes(b.status) ? b.status : (direction === 'outgoing' ? 'shipped' : 'in_transit');
    const expected = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expectedDate || '')) ? b.expectedDate : null;
    const orderId = /^[0-9A-Za-z!_-]{3,40}$/.test(String(b.ebayOrderId || '')) ? String(b.ebayOrderId) : null;
    return { errors, s: { direction, carrier, trackingNumber: number, label: line(b.label, 100), status, expectedDate: expected, ebayOrderId: orderId, source: 'manual' }, raw: b };
  }
  const shipPage = async (req, extra = {}) => {
    const [all, awaiting] = await Promise.all([db.shipments(), db.ordersAwaitingShipment()]);
    const open = d => all.filter(x => x.direction === d && x.status !== 'delivered');
    return req.ctx('shipments', { awaiting, outgoing: open('outgoing'), incoming: open('incoming'), delivered: all.filter(x => x.status === 'delivered').slice(0, 15), ...extra });
  };
  admin.get('/shipments', ah(async (req, res) => send(res, adm.shipments(await shipPage(req)))));
  admin.post('/shipments/paste', ah(async (req, res) => {
    const found = shipping.extractTracking(req.body.text);
    if (!found.length) return res.redirect(303, flashUrl('/admin/shipments', 'No tracking numbers found in that text. Use "Add a package" below for FedEx, DHL or other formats.', 'bad'));
    let added = 0, dup = 0;
    for (const f of found) {
      try { await db.createShipment({ direction: 'incoming', carrier: f.carrier, trackingNumber: f.number, label: line(req.body.label, 100), status: 'in_transit', source: 'pasted' }); added++; }
      catch (e) { if (e.code === '23505') dup++; else throw e; }
    }
    res.redirect(303, flashUrl('/admin/shipments', `Added ${added} package${added === 1 ? '' : 's'}${dup ? `, ${dup} already tracked` : ''}.`));
  }));
  admin.post('/shipments', ah(async (req, res) => {
    const { errors, s } = parseShipment(req.body);
    if (Object.keys(errors).length) return send(res, adm.shipments(await shipPage(req, { form: { ...req.body }, errors })), 400);
    try { await db.createShipment(s); }
    catch (e) { if (e.code === '23505') return send(res, adm.shipments(await shipPage(req, { form: { ...req.body }, errors: { trackingNumber: 'That tracking number is already on the list.' } })), 400); throw e; }
    res.redirect(303, flashUrl('/admin/shipments', 'Package added.'));
  }));
  admin.post('/shipments/:id', ah(async (req, res) => {
    const cur = await db.shipment(req.params.id);
    if (!cur || !STATUSES.includes(req.body.status)) return res.redirect(303, '/admin/shipments');
    await db.updateShipment(cur.id, req.body.status, cur.deliveredAt);
    if (req.body.status === 'delivered' && cur.status !== 'delivered') {
      const what = cur.label || cur.trackingNumber;
      await safe(() => db.notify('shipment', `Package delivered: ${what}`, cur.direction === 'incoming' ? 'Incoming package arrived.' : 'Your package reached the buyer.', '/admin/shipments'));
      await safe(() => discord.send('alerts', { embeds: [discord.embed({ kind: 'info', title: `📬 Delivered: ${what}`, description: cur.direction === 'incoming' ? 'An incoming package arrived.' : 'An outgoing package was delivered to the buyer.' })] }));
    }
    res.redirect(303, flashUrl('/admin/shipments', 'Package updated.'));
  }));
  admin.post('/shipments/:id/delete', ah(async (req, res) => {
    if (db.isId(req.params.id)) await db.deleteShipment(req.params.id);
    res.redirect(303, flashUrl('/admin/shipments', 'Package removed.'));
  }));

  // ---------- admin: analytics ----------
  admin.get('/analytics', ah(async (req, res) => {
    const r = await report.build();
    const all = await db.listings();
    const byId = new Map(all.map(l => [l.id, l]));
    const stats = await db.listingStats(db.ago(7 * db.DAY));
    const rows = stats.map(s => ({ title: byId.get(s.listing_id)?.title || '(deleted)', views: Number(s.views), visitors: Number(s.unique_viewers), clicks: Number(s.clicks) }))
      .sort((a, b) => b.views - a.views);
    send(res, adm.analytics(await req.ctx('analytics', {
      traffic: r.traffic, rows,
      cmp: { views: report.delta(r.traffic.views, r.prev.views), visitors: report.delta(r.traffic.visitors, r.prev.visitors), clicks: report.delta(r.traffic.clicks, r.prev.clicks) },
      sales: { count: r.sales.count, revenue: r.sales.revenue, known: r.sales.ebayConnected },
      reportTargets: [discord.configured() && 'Discord', mail.configured() && 'your email', 'this dashboard'].filter(Boolean).join(', '),
    })));
  }));
  admin.post('/analytics/send-report', ah(async (req, res) => {
    const r = await report.deliver({ force: true });
    const parts = [r.discord.ok ? 'Discord: sent' : `Discord: ${r.discord.error === 'not_configured' ? 'not set up' : 'failed'}`, `Email: ${r.email.status.replace('_', ' ')}`];
    res.redirect(303, flashUrl('/admin/analytics', `Report sent. ${parts.join('. ')}.`));
  }));

  // ---------- admin: integrations ----------
  admin.get('/integrations', ah(async (req, res) => {
    const b = baseUrl(req);
    const [eb, sync, weekly] = await Promise.all([ebay.status(), db.getSetting('cron:sync'), db.getSetting('cron:weekly')]);
    send(res, adm.integrations(await req.ctx('integrations', {
      discord: { configured: discord.configured() }, mailConfigured: mail.configured(), ebay: eb,
      cron: { sync, weekly }, urls: { callback: `${b}/admin/ebay/callback`, deletion: ebay.deletionEndpoint() },
      hot: { views: Number(process.env.HOT_VIEWS) || 10, clicks: Number(process.env.HOT_CLICKS) || 3 },
    })));
  }));
  admin.post('/integrations/discord-test', ah(async (req, res) => {
    const r = await discord.send('alerts', { embeds: [discord.embed({ kind: 'info', title: '✅ Discord is connected', description: 'Alerts from Mile High Retro + PC will show up here.' })] });
    res.redirect(303, r.ok ? flashUrl('/admin/integrations', 'Test message sent. Check Discord.') : flashUrl('/admin/integrations', `Discord test failed: ${r.error}`, 'bad'));
  }));

  admin.get('/ebay/connect', (req, res) => {
    if (!ebay.configured()) return res.redirect(flashUrl('/admin/integrations', 'Add the eBay keys in Netlify first.', 'bad'));
    res.redirect(302, ebay.connectUrl(req.sess.adminId));
  });
  admin.get('/ebay/callback', ah(async (req, res) => {
    if (req.query.error) return res.redirect(flashUrl('/admin/integrations', 'eBay sign-in was cancelled or declined.', 'bad'));
    if (!auth.checkState(String(req.query.state || ''), req.sess.adminId) || !req.query.code) return res.redirect(flashUrl('/admin/integrations', 'That eBay sign-in link was invalid or expired. Try Connect again.', 'bad'));
    try { await ebay.finishConnect(String(req.query.code)); }
    catch (e) { return res.redirect(flashUrl('/admin/integrations', `Could not finish connecting eBay: ${e.message}`, 'bad')); }
    const r = await ebay.syncOrders(); // first run records the last 30 days quietly
    res.redirect(flashUrl('/admin/integrations', r.error ? `Connected, but the first sync failed: ${r.error}` : 'eBay connected. Sales will be tracked from now on.', r.error ? 'bad' : 'ok'));
  }));
  admin.post('/ebay/sync', ah(async (req, res) => {
    const r = await ebay.syncOrders();
    res.redirect(303, r.error ? flashUrl('/admin/integrations', `Sync failed: ${r.error}`, 'bad') : flashUrl('/admin/integrations', r.skipped ? `Skipped: ${r.skipped}.` : `Synced ${r.orders} orders, ${r.sales} new sale${r.sales === 1 ? '' : 's'}.`));
  }));
  admin.post('/ebay/disconnect', ah(async (req, res) => { await ebay.disconnect(); res.redirect(303, flashUrl('/admin/integrations', 'eBay disconnected.')); }));

  // ---------- admin: messages ----------
  admin.get('/messages', ah(async (req, res) => send(res, adm.messages(await req.ctx('messages', { items: await db.messages() })))));
  admin.get('/messages/:id', ah(async (req, res) => {
    const m = await db.message(req.params.id);
    if (!m) return res.redirect('/admin/messages');
    if (!m.read) { await db.updateMessage(m.id, { read: true }); await db.markLinkRead(`/admin/messages/${m.id}`); }
    send(res, adm.messageView(await req.ctx('messages', { msg: m })));
  }));
  admin.post('/messages/:id/delete', ah(async (req, res) => {
    if (db.isId(req.params.id)) { await db.deleteMessage(req.params.id); await db.deleteNotificationsByLink(`/admin/messages/${req.params.id}`); }
    res.redirect(303, flashUrl('/admin/messages', 'Message deleted.'));
  }));

  // ---------- admin: notifications ----------
  admin.get('/notifications', ah(async (req, res) => send(res, adm.notifications(await req.ctx('notifications', { items: await db.notifications() })))));
  admin.get('/notifications/:id/open', ah(async (req, res) => {
    const n = await db.notification(req.params.id);
    if (!n) return res.redirect('/admin/notifications');
    await db.markNotificationRead(n.id);
    res.redirect(n.link && n.link.startsWith('/admin/') ? n.link : '/admin/notifications');
  }));
  admin.post('/notifications/read-all', ah(async (req, res) => { await db.markAllNotificationsRead(); res.redirect(303, '/admin/notifications'); }));

  // ---------- admin: account ----------
  admin.get('/account', ah(async (req, res) => send(res, adm.account(await req.ctx('account')))));
  admin.post('/account', ah(async (req, res) => {
    const next = String(req.body.next || '');
    if (!auth.verifyPassword(String(req.body.current || ''), req.admin.password_hash)) return send(res, adm.account(await req.ctx('account', { error: 'Current password is wrong.' })), 400);
    if (next.length < 10) return send(res, adm.account(await req.ctx('account', { error: 'New password must be at least 10 characters.' })), 400);
    await db.setAdminPassword(req.admin.id, auth.hashPassword(next));
    auth.destroySession(res); // old sessions are now invalid anyway; sign in again with the new password
    res.redirect(303, '/admin/login');
  }));

  // ---------- fallbacks ----------
  app.use((req, res) => send(res, pub.notFound({ path: '' }), 404));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    res.status(500).type('text').send(`Something went wrong on our end.${setupHint(err)}`);
  });
  return app;
}

module.exports = { createApp };