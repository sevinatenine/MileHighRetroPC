'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
require('./lib/env').load();
const db = require('./lib/db');
const auth = require('./lib/auth');
const mail = require('./lib/mail');
const { isEbayUrl, isHttpsUrl } = require('./lib/html');
const pub = require('./lib/views-public');
const adm = require('./lib/views-admin');

db.load();

// ---------- first-run admin ----------
(function bootstrapAdmin() {
  const d = db.get();
  if (d.admins.length) return;
  const username = process.env.ADMIN_USER || 'admin';
  const generated = !process.env.ADMIN_PASSWORD;
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  d.admins.push({ id: db.id(), username, passwordHash: auth.hashPassword(password), createdAt: db.now() });
  db.save();
  console.log(`\nCreated admin account "${username}".`);
  if (generated) console.log(`Temporary password: ${password}\nLog in at /admin and change it under Account.\n`);
})();

// ---------- helpers ----------
const line = (s, max) => String(s ?? '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, max);
const clean = (s, max) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const counts = () => {
  const d = db.get();
  return { messages: d.messages.filter(m => !m.read).length, notifications: d.notifications.filter(n => !n.read).length };
};
const activeListings = pred => db.get().listings.filter(l => l.status === 'active' && pred(l));

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY;
  app.set('trust proxy', v === 'true' ? 1 : (Number.isNaN(Number(v)) ? v : Number(v)));
}
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' https: data:; style-src 'self' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'");
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));

const send = (res, body, status = 200) => res.status(status).type('html').send(body);

// ---------- public pages ----------
app.get('/', (req, res) => send(res, pub.home({ path: '/', latest: activeListings(() => true).slice(0, 4) })));

app.get('/consoles', (req, res) => {
  const all = activeListings(l => l.category === 'console');
  const platforms = [...new Set(all.map(l => l.platform).filter(Boolean))].sort();
  const platform = platforms.includes(req.query.platform) ? req.query.platform : '';
  send(res, pub.consoles({ path: '/consoles', platforms, platform, items: platform ? all.filter(l => l.platform === platform) : all }));
});
app.get('/pc-building', (req, res) => send(res, pub.pcBuilding({ path: '/pc-building', items: activeListings(l => l.category === 'pc') })));
app.get('/repair', (req, res) => send(res, pub.repair({ path: '/repair' })));
app.get('/about', (req, res) => send(res, pub.about({ path: '/about' })));

app.get('/contact', (req, res) => {
  const topic = pub.TOPICS[req.query.topic] ? req.query.topic : 'other';
  send(res, pub.contact({ path: '/contact', sent: req.query.sent === '1', form: { topic } }));
});

app.post('/contact', (req, res) => {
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
  if (!auth.limit('contact:' + req.ip, 5, 60 * 60 * 1000)) {
    return send(res, pub.contact({ path: '/contact', form, error: 'Too many messages from this connection. Try again in an hour.' }), 429);
  }

  const d = db.get();
  const msg = { id: db.id(), ...form, read: false, emailStatus: 'pending', createdAt: db.now() };
  d.messages.unshift(msg);
  db.notify('message', `New message from ${msg.name}`, `${pub.TOPICS[msg.topic]}: ${msg.message.slice(0, 80)}`, `/admin/messages/${msg.id}`);
  db.save();
  res.redirect(303, '/contact?sent=1');

  // Email after responding so the visitor isn't waiting on SMTP.
  mail.sendContactEmail(msg, pub.TOPICS[msg.topic]).then(r => {
    msg.emailStatus = r.status;
    if (r.error) msg.emailError = r.error;
    if (r.status === 'failed') db.notify('email_failed', 'Email notification failed', `Message from ${msg.name} is saved here, but the email did not send.`, `/admin/messages/${msg.id}`);
    db.save();
  });
});

// ---------- admin auth ----------
const noStore = (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); };
app.use('/admin', noStore);

app.get('/admin/login', (req, res) => auth.getSession(req) ? res.redirect('/admin') : send(res, adm.login({})));
app.post('/admin/login', (req, res) => {
  if (!auth.limit('login:' + req.ip, 8, 15 * 60 * 1000)) return send(res, adm.login({ error: 'Too many attempts. Wait 15 minutes.' }), 429);
  const a = db.get().admins.find(x => x.username === line(req.body.username, 60));
  const ok = a && auth.verifyPassword(String(req.body.password || ''), a.passwordHash);
  if (!ok) return send(res, adm.login({ error: 'Wrong username or password.' }), 401);
  auth.createSession(res, a.id);
  res.redirect(303, '/admin');
});

const admin = express.Router();
admin.use((req, res, next) => {
  const s = auth.getSession(req);
  if (!s) return res.redirect('/admin/login');
  req.sess = s;
  if (req.method === 'POST' && !auth.checkCsrf(req, s)) return res.status(403).send('Invalid form token. Go back, refresh, and try again.');
  req.ctx = (active, extra = {}) => ({ active, csrf: s.csrf, counts: counts(), flash: line(req.query.ok, 100), ...extra });
  next();
});
app.use('/admin', admin);

admin.post('/logout', (req, res) => { auth.destroySession(req, res); res.redirect(303, '/admin/login'); });

admin.get('/', (req, res) => {
  const d = db.get();
  send(res, adm.dashboard(req.ctx('dashboard', {
    mailConfigured: mail.configured(),
    recent: d.notifications.slice(0, 8),
    stats: {
      unreadMessages: counts().messages,
      activeListings: d.listings.filter(l => l.status === 'active').length,
      soldListings: d.listings.filter(l => l.status === 'sold').length,
    },
  })));
});

// live badge polling
admin.get('/api/unread', (req, res) => {
  const c = counts();
  const latest = db.get().notifications.find(n => !n.read);
  res.json({ ...c, latest: latest ? { title: latest.title, body: latest.body } : null });
});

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
  if (!isEbayUrl(l.ebayUrl)) errors.ebayUrl = 'Enter a full https link to an eBay page, like https://www.ebay.com/itm/123.';
  if (l.imageUrl && !isHttpsUrl(l.imageUrl)) errors.imageUrl = 'Photo links must start with https://.';
  const p = String(b.price ?? '').replace(/[$,\s]/g, '');
  if (p !== '') {
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(p)) errors.price = 'Enter a price like 149.99, or leave it blank.';
    else l.price = Math.round(parseFloat(p) * 100) / 100;
  }
  return { l, errors };
}
const platformList = () => [...new Set(db.get().listings.map(l => l.platform).filter(Boolean))].sort();

admin.get('/listings', (req, res) => send(res, adm.listings(req.ctx('listings', { items: db.get().listings }))));
admin.get('/listings/new', (req, res) => send(res, adm.listingForm(req.ctx('listings', { platforms: platformList() }))));
admin.post('/listings', (req, res) => {
  const { l, errors } = parseListing(req.body);
  if (Object.keys(errors).length) return send(res, adm.listingForm(req.ctx('listings', { form: { ...l, price: req.body.price }, errors, platforms: platformList() })), 400);
  db.get().listings.unshift({ id: db.id(), ...l, createdAt: db.now(), updatedAt: db.now() });
  db.save();
  res.redirect(303, '/admin/listings?ok=' + encodeURIComponent('Listing created.'));
});
admin.get('/listings/:id/edit', (req, res) => {
  const l = db.get().listings.find(x => x.id === req.params.id);
  if (!l) return res.redirect('/admin/listings');
  send(res, adm.listingForm(req.ctx('listings', { id: l.id, form: l, platforms: platformList() })));
});
admin.post('/listings/:id', (req, res) => {
  const existing = db.get().listings.find(x => x.id === req.params.id);
  if (!existing) return res.redirect('/admin/listings');
  const { l, errors } = parseListing(req.body);
  if (Object.keys(errors).length) return send(res, adm.listingForm(req.ctx('listings', { id: existing.id, form: { ...l, price: req.body.price }, errors, platforms: platformList() })), 400);
  Object.assign(existing, l, { updatedAt: db.now() });
  db.save();
  res.redirect(303, '/admin/listings?ok=' + encodeURIComponent('Listing saved.'));
});
admin.post('/listings/:id/delete', (req, res) => {
  const d = db.get();
  d.listings = d.listings.filter(x => x.id !== req.params.id);
  db.save();
  res.redirect(303, '/admin/listings?ok=' + encodeURIComponent('Listing deleted.'));
});

// ---------- admin: messages ----------
admin.get('/messages', (req, res) => send(res, adm.messages(req.ctx('messages', { items: db.get().messages }))));
admin.get('/messages/:id', (req, res) => {
  const d = db.get();
  const m = d.messages.find(x => x.id === req.params.id);
  if (!m) return res.redirect('/admin/messages');
  if (!m.read) {
    m.read = true;
    d.notifications.forEach(n => { if (n.link === `/admin/messages/${m.id}`) n.read = true; });
    db.save();
  }
  send(res, adm.messageView(req.ctx('messages', { msg: m })));
});
admin.post('/messages/:id/delete', (req, res) => {
  const d = db.get();
  d.messages = d.messages.filter(x => x.id !== req.params.id);
  d.notifications = d.notifications.filter(n => n.link !== `/admin/messages/${req.params.id}`);
  db.save();
  res.redirect(303, '/admin/messages?ok=' + encodeURIComponent('Message deleted.'));
});

// ---------- admin: notifications ----------
admin.get('/notifications', (req, res) => send(res, adm.notifications(req.ctx('notifications', { items: db.get().notifications }))));
admin.get('/notifications/:id/open', (req, res) => {
  const n = db.get().notifications.find(x => x.id === req.params.id);
  if (!n) return res.redirect('/admin/notifications');
  n.read = true;
  db.save();
  res.redirect(n.link && n.link.startsWith('/admin/') ? n.link : '/admin/notifications');
});
admin.post('/notifications/read-all', (req, res) => {
  db.get().notifications.forEach(n => { n.read = true; });
  db.save();
  res.redirect(303, '/admin/notifications');
});

// ---------- admin: account ----------
admin.get('/account', (req, res) => send(res, adm.account(req.ctx('account'))));
admin.post('/account', (req, res) => {
  const a = db.get().admins.find(x => x.id === req.sess.adminId);
  const next = String(req.body.next || '');
  if (!a || !auth.verifyPassword(String(req.body.current || ''), a.passwordHash)) return send(res, adm.account(req.ctx('account', { error: 'Current password is wrong.' })), 400);
  if (next.length < 10) return send(res, adm.account(req.ctx('account', { error: 'New password must be at least 10 characters.' })), 400);
  a.passwordHash = auth.hashPassword(next);
  db.save();
  res.redirect(303, '/admin?ok=' + encodeURIComponent('Password changed.'));
});

// ---------- fallbacks ----------
app.use((req, res) => send(res, pub.notFound({ path: '' }), 404));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong on our end.');
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Mile High Retro + PC running at http://localhost:${PORT}`);
  console.log(mail.configured() ? `Contact emails go to ${process.env.CONTACT_TO}` : 'Email not configured (set SMTP_* and CONTACT_TO in .env). Messages still save to the admin inbox.');
});
