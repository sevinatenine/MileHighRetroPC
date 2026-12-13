'use strict';
// End-to-end smoke test: runs the real app against an in-memory fake of Supabase, with eBay and Discord mocked.
//   npm test
const crypto = require('crypto');
Object.assign(process.env, {
  SESSION_SECRET: 'test-secret-test-secret-test-secret-123', SUPABASE_URL: 'http://fake', SUPABASE_SERVICE_ROLE_KEY: 'fake',
  ADMIN_USER: 'admin', ADMIN_PASSWORD: 'correct-horse-battery', NETLIFY_DEV: '1',
  DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/123/abc', DISCORD_MENTION_USER_ID: '123456789012345678',
  EBAY_CLIENT_ID: 'cid', EBAY_CLIENT_SECRET: 'csec', EBAY_RUNAME: 'Test-RuName', EBAY_VERIFICATION_TOKEN: 'v'.repeat(40),
  SITE_URL: 'https://shop.example.com', HOT_VIEWS: '3',
});
delete process.env.SMTP_HOST; delete process.env.NETLIFY;

const { createFake } = require('./fake-supabase');
const fake = createFake();
const db = require('../lib/db');
db.setClient(fake);

const realFetch = global.fetch;
const calls = { discord: [], token: [], orders: 0, browse: 0 };
let ebayOrders = [];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  if (u.startsWith('https://discord.com/api/webhooks/')) { calls.discord.push(JSON.parse(opts.body)); return new Response(null, { status: 204 }); }
  if (u.includes('/identity/v1/oauth2/token')) { calls.token.push(Object.fromEntries(new URLSearchParams(opts.body))); return json({ access_token: 'AT', expires_in: 7200, refresh_token: 'RT-secret', refresh_token_expires_in: 47304000 }); }
  if (u.includes('/shipping_fulfillment')) { calls.shipLookups = (calls.shipLookups || 0) + 1; return json({ fulfillments: [{ shipmentTrackingNumber: '9400111899223197428490', shippingCarrierCode: 'USPS' }] }); }
  if (u.includes('/sell/fulfillment/v1/order')) { calls.orders++; return json({ orders: ebayOrders }); }
  if (u.includes('/buy/browse/v1/item/get_item_by_legacy_id')) { calls.browse++; return json({ title: 'Super Nintendo Console', price: { value: '89.99' }, image: { imageUrl: 'https://i.ebayimg.com/x.jpg' }, condition: 'Used', shortDescription: 'Works.' }); }
  throw new Error('unexpected fetch: ' + u);
};

const { createApp } = require('../lib/app');
const jobs = require('../lib/jobs');
const report = require('../lib/report');
const ebay = require('../lib/ebay');

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ok   ' + label); } else { fail++; console.log('  FAIL ' + label); } };
const section = s => console.log('\n' + s);

let base, cookie = '';
async function http(method, path, { form, ua = 'Mozilla/5.0 (test)', ip = '1.2.3.4', anon = false } = {}) {
  const headers = { 'user-agent': ua, 'x-nf-client-connection-ip': ip };
  if (cookie && !anon) headers.cookie = cookie;
  let body;
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  const r = await realFetch(base + path, { method, headers, body, redirect: 'manual' });
  const sc = r.headers.get('set-cookie');
  if (sc && !anon) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
  return { status: r.status, text: await r.text(), loc: r.headers.get('location') || '' };
}
const csrfFrom = html => (html.match(/name="_csrf" value="([^"]+)"/) || [])[1];
const adminPost = async (path, form, csrfPage = '/admin/account') => {
  const csrf = csrfFrom((await http('GET', csrfPage)).text);
  return http('POST', path, { form: { _csrf: csrf, ...form } });
};
const events = () => fake.tables.listing_events;

(async () => {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  section('public site');
  let r = await http('GET', '/'); ok(r.status === 200 && r.text.includes('Mile High Retro'), 'home page renders');
  r = await http('GET', '/robots.txt'); ok(r.text.includes('Disallow: /admin') && r.text.includes('shop.example.com/sitemap.xml'), 'robots.txt');
  r = await http('GET', '/nope'); ok(r.status === 404, '404 page');

  section('admin login');
  r = await http('GET', '/admin'); ok(r.status === 302 && r.loc === '/admin/login', 'admin redirects to login when signed out');
  r = await http('POST', '/admin/login', { form: { username: 'admin', password: 'wrong-password' } }); ok(r.status === 401, 'wrong password rejected');
  r = await http('POST', '/admin/login', { form: { username: 'admin', password: 'correct-horse-battery' } }); ok(r.status === 303 && cookie.startsWith('mhr_sid='), 'login works (admin bootstrapped from env)');
  ok(fake.tables.admins.length === 1, 'exactly one admin row created');
  r = await http('GET', '/admin'); ok(r.status === 200 && r.text.includes('Dashboard'), 'dashboard loads');
  ok(r.text.includes('Email is not set up'), 'dashboard warns that email is not set up');

  section('listings');
  const csrf = csrfFrom((await http('GET', '/admin/listings/new')).text);
  r = await http('POST', '/admin/listings', { form: { title: 'x', ebayUrl: 'https://www.ebay.com/itm/111111111111' } }); ok(r.status === 403, 'POST without CSRF token is rejected');
  const mk = (title, itemId, extra = {}) => http('POST', '/admin/listings', { form: { _csrf: csrf, title, ebayUrl: `https://www.ebay.com/itm/${itemId}`, price: '99.50', platform: 'Nintendo 64', category: 'console', status: 'active', ...extra } });
  r = await mk('N64 Console', '123456789012'); ok(r.status === 303, 'create listing #1');
  r = await mk('Gaming PC', '222222222222', { category: 'pc', platform: '' }); ok(r.status === 303, 'create listing #2 (PC)');
  r = await mk('Hidden thing', '333333333333', { status: 'hidden' }); ok(r.status === 303, 'create hidden listing');
  r = await mk('Dup', '123456789012'); ok(r.status === 400 && r.text.includes('already listed'), 'duplicate eBay item rejected');
  r = await http('POST', '/admin/listings', { form: { _csrf: csrf, title: 'Bad', ebayUrl: 'https://evil.example.com/itm/1' } }); ok(r.status === 400, 'non-eBay link rejected');
  const L = Object.fromEntries(fake.tables.listings.map(l => [l.title, l]));
  ok(L['N64 Console'].ebay_item_id === '123456789012', 'eBay item number parsed from link');
  r = await http('GET', '/consoles', { anon: true }); ok(r.text.includes('N64 Console') && !r.text.includes('Hidden thing'), 'consoles page shows active, hides hidden');
  r = await http('GET', '/pc-building', { anon: true }); ok(r.text.includes('Gaming PC'), 'pc page shows PC');

  section('view + click tracking');
  r = await http('GET', `/listing/${L['N64 Console'].id}`, { anon: true });
  ok(r.status === 200 && r.text.includes('application/ld+json') && r.text.includes('/go/'), 'item page renders with structured data and tracked eBay link');
  ok(events().filter(e => e.kind === 'view').length === 1, 'human view recorded');
  await http('GET', `/listing/${L['N64 Console'].id}`, { anon: true, ua: 'Googlebot/2.1' });
  ok(events().filter(e => e.kind === 'view').length === 1, 'bot view ignored');
  r = await http('GET', `/listing/${L['Hidden thing'].id}`, { anon: true }); ok(r.status === 404, 'hidden listing is 404');
  r = await http('GET', '/listing/not-a-uuid', { anon: true }); ok(r.status === 404, 'bad id is 404 (not a 500)');
  r = await http('GET', `/go/${L['N64 Console'].id}`, { anon: true }); ok(r.status === 302 && r.loc === 'https://www.ebay.com/itm/123456789012', '/go redirects to eBay');
  ok(events().filter(e => e.kind === 'click').length === 1, 'click recorded');

  section('contact form + Discord');
  const contact = (extra = {}) => http('POST', '/contact', { anon: true, ip: '8.8.8.8', form: { name: 'Pat', email: 'pat@example.com', topic: 'repair', message: 'Hello @everyone my SNES will not boot', ...extra } });
  r = await contact({ email: 'nope' }); ok(r.status === 400, 'invalid email rejected');
  r = await contact({ website: 'spam' }); ok(r.status === 303 && fake.tables.messages.length === 0, 'honeypot silently dropped');
  const before = calls.discord.length;
  r = await contact(); ok(r.status === 303 && r.loc === '/contact?sent=1', 'valid message accepted');
  ok(fake.tables.messages.length === 1 && fake.tables.messages[0].discord_status === 'sent' && fake.tables.messages[0].email_status === 'not_configured', 'message saved with delivery statuses');
  const dm = calls.discord[calls.discord.length - 1];
  ok(calls.discord.length === before + 1 && dm.embeds[0].description.includes('SNES') && dm.allowed_mentions.parse.length === 0, 'Discord alert sent with mentions disabled');
  ok(fake.tables.notifications.some(n => n.type === 'message'), 'admin notification created');
  for (let i = 0; i < 4; i++) await contact();
  r = await contact(); ok(r.status === 429, '6th message in an hour is rate limited');
  r = await http('GET', `/contact?item=${L['N64 Console'].id}`, { anon: true }); ok(r.text.includes('Question about: N64 Console'), 'contact form pre-fills from item page');

  section('admin pages');
  for (const p of ['/admin/listings', '/admin/analytics', '/admin/integrations', '/admin/messages', '/admin/notifications', '/admin/account', '/admin/listings/import']) {
    r = await http('GET', p); ok(r.status === 200, `GET ${p}`);
  }
  const msgId = fake.tables.messages[0].id;
  r = await http('GET', `/admin/messages/${msgId}`); ok(r.status === 200 && r.text.includes('Discord: sent'), 'message view shows delivery status');
  ok(fake.tables.messages[0].read === true, 'viewing marks message read');
  r = await http('GET', '/admin/api/unread'); ok(r.status === 200 && JSON.parse(r.text).messages >= 0, 'unread badge API');
  r = await http('GET', `/admin/listings/${L['N64 Console'].id}/edit`); ok(r.status === 200 && r.text.includes('N64 Console'), 'edit form loads');

  section('eBay auto-fill and bulk import');
  r = await adminPost('/admin/listings/autofill', { ebayUrl: 'https://www.ebay.com/itm/444444444444', title: '', price: '' }, '/admin/listings/new');
  ok(r.status === 200 && r.text.includes('Super Nintendo Console') && r.text.includes('89.99'), 'autofill fills title and price');
  r = await adminPost('/admin/listings/import', { links: 'https://www.ebay.com/itm/555555555555\nhttps://www.ebay.com/itm/123456789012\nhttps://example.com/x', category: 'console' }, '/admin/listings/import');
  ok(r.text.includes('Added') && r.text.includes('already listed') && r.text.includes('not an eBay link'), 'bulk import adds, skips duplicates and non-eBay links');

  section('eBay connect + order sync');
  r = await http('GET', '/admin/ebay/connect'); ok(r.status === 302 && r.loc.startsWith('https://auth.ebay.com/oauth2/authorize?') && r.loc.includes('redirect_uri=Test-RuName') && r.loc.includes('sell.fulfillment.readonly'), 'connect redirects to eBay consent with RuName + read-only scope');
  const state = new URL(r.loc).searchParams.get('state');
  r = await http('GET', '/admin/ebay/callback?code=abc&state=forged'); ok(r.loc.includes('bad='), 'callback rejects a forged state');
  ebayOrders = [{ orderId: '10-1', creationDate: '2026-12-10T10:00:00.000Z', buyer: { username: 'oldbuyer' }, orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'FULFILLED', cancelStatus: { cancelState: 'NONE_REQUESTED' }, pricingSummary: { total: { value: '99.50', currency: 'USD' } }, lineItems: [{ legacyItemId: '123456789012', title: 'N64 Console', quantity: 1, total: { value: '99.50' } }] }];
  const discordBefore = calls.discord.length;
  r = await http('GET', `/admin/ebay/callback?code=abc&state=${encodeURIComponent(state)}`);
  ok(r.loc.startsWith('/admin/integrations?ok='), 'callback accepts valid state and connects');
  // (the autofill test earlier already made a client_credentials call, so look for the auth-code exchange specifically)
  const exch = calls.token.find(t => t.grant_type === 'authorization_code');
  ok(exch && exch.redirect_uri === 'Test-RuName' && exch.code === 'abc', 'code exchanged using the RuName');
  ok(!JSON.stringify(fake.tables.settings).includes('RT-secret'), 'refresh token is encrypted at rest');
  ok(calls.discord.length === discordBefore, 'first sync is a quiet baseline (no sale alerts)');
  ok(fake.tables.listings.find(l => l.title === 'N64 Console').status === 'sold', 'baseline still marks the matching listing sold');
  ebayOrders.push({ orderId: '10-2', creationDate: '2026-12-12T18:00:00.000Z', buyer: { username: 'newbuyer' }, orderPaymentStatus: 'PAID', cancelStatus: { cancelState: 'NONE_REQUESTED' }, pricingSummary: { total: { value: '650.00', currency: 'USD' } }, lineItems: [{ legacyItemId: '222222222222', title: 'Gaming PC', quantity: 1, total: { value: '650.00' } }] });
  let s = await ebay.syncOrders();
  ok(s.sales === 1, 'new paid order detected');
  const sale = calls.discord.find(c => c.embeds[0].title.includes('eBay sale'));
  ok(sale && sale.embeds[0].title.includes('$650.00') && sale.content.startsWith('<@123456789012345678>') && sale.allowed_mentions.users[0] === '123456789012345678', 'sale alert pings you with the right amount');
  ok(fake.tables.listings.find(l => l.title === 'Gaming PC').status === 'sold', 'sold item is auto-marked sold');
  const n = calls.discord.length; s = await ebay.syncOrders(); ok(s.sales === 0 && calls.discord.length === n, 'second sync does not re-alert');
  ebayOrders[1].cancelStatus.cancelState = 'CANCELED'; await ebay.syncOrders();
  ok(calls.discord.some(c => c.embeds[0].title.includes('cancelled')), 'cancellation alert');

  section('package tracking');
  const shipping = require('../lib/shipping');
  ok(shipping.detectCarrier('1Z999AA10123456784') === 'ups' && shipping.detectCarrier('TBA123456789012') === 'amazon' && shipping.detectCarrier('9400111899223197428490') === 'usps', 'carrier detection');
  ok(shipping.extractTracking('Your order shipped! UPS 1Z999AA10123456784, order #114-1234567-8901234, also TBA123456789012').length === 2, 'extractor finds tracking numbers, ignores order numbers');
  // the sold N64 was already shipped on eBay: its tracking number was imported during the sync above
  const imported = fake.tables.shipments.find(x => x.ebay_order_id === '10-1');
  ok(imported && imported.direction === 'outgoing' && imported.carrier === 'usps' && imported.source === 'ebay', 'shipped eBay order imports its tracking number');
  ok(calls.shipLookups === 1, 'imported once, not re-fetched on later syncs');
  r = await http('GET', '/admin/shipments'); ok(r.status === 200 && r.text.includes('Needs shipping') && r.text.includes('tools.usps.com'), 'shipments page lists tracking link');
  r = await adminPost('/admin/shipments', { direction: 'incoming', carrier: 'auto', trackingNumber: '1Z999AA10123456784', label: 'RAM from Amazon' }, '/admin/shipments');
  ok(r.status === 303 && fake.tables.shipments.find(x => x.tracking_number === '1Z999AA10123456784').carrier === 'ups', 'add incoming package with auto-detected carrier');
  r = await adminPost('/admin/shipments', { direction: 'incoming', trackingNumber: '1Z999AA10123456784' }, '/admin/shipments'); ok(r.status === 400 && r.text.includes('already on the list'), 'duplicate tracking number rejected');
  r = await adminPost('/admin/shipments', { direction: 'incoming', trackingNumber: 'ab' }, '/admin/shipments'); ok(r.status === 400, 'bad tracking number rejected');
  r = await adminPost('/admin/shipments/paste', { text: 'Walmart: your package shipped, tracking TBA987654321098 and 1Z999AA10123456784', label: 'Walmart order' }, '/admin/shipments');
  ok(r.status === 303 && fake.tables.shipments.some(x => x.tracking_number === 'TBA987654321098' && x.carrier === 'amazon' && x.source === 'pasted'), 'paste import adds new numbers');
  ok(fake.tables.shipments.filter(x => x.tracking_number === '1Z999AA10123456784').length === 1, 'paste import skips already-tracked numbers');
  const pk = fake.tables.shipments.find(x => x.tracking_number === '1Z999AA10123456784');
  const dBefore = calls.discord.length;
  r = await adminPost(`/admin/shipments/${pk.id}`, { status: 'delivered' }, '/admin/shipments');
  ok(fake.tables.shipments.find(x => x.id === pk.id).status === 'delivered' && fake.tables.shipments.find(x => x.id === pk.id).delivered_at, 'mark delivered stores the time');
  ok(calls.discord.length === dBefore + 1 && calls.discord[dBefore].embeds[0].title.includes('Delivered'), 'delivery posts to Discord');
  // unshipped paid order older than 48h triggers one alert
  await db.saveOrder({ ebayOrderId: '99-1', buyer: 'slowbuyer', total: 40, currency: 'USD', paymentStatus: 'PAID', cancelled: false, fulfillmentStatus: 'NOT_STARTED', orderedAt: new Date(Date.now() - 5 * 86400e3).toISOString(), notified: true, items: [{ itemId: null, title: 'SNES controller', qty: 1, price: 40 }] });
  r = await http('GET', '/admin/shipments'); ok(r.text.includes('SNES controller'), 'unshipped order appears under Needs shipping');
  const sb = calls.discord.length; let sh = await jobs.checkShipping();
  ok(sh.alerts === 1 && calls.discord[sb].embeds[0].title.includes('needs shipping'), 'late-to-ship alert sent');
  sh = await jobs.checkShipping(); ok(sh.alerts === 0, 'late-to-ship alert is not repeated');
  r = await adminPost('/admin/shipments', { direction: 'outgoing', status: 'shipped', ebayOrderId: '99-1', trackingNumber: '9400111899223197428499', label: 'SNES controller' }, '/admin/shipments');
  r = await http('GET', '/admin/shipments'); ok(!r.text.includes('SNES controller</strong><br><small>slowbuyer'), 'adding tracking clears it from Needs shipping');
  r = await http('GET', '/admin'); ok(r.status === 200 && r.text.includes('incoming packages'), 'dashboard shows package counts');

  section('hot items');
  const hotListing = fake.tables.listings.find(l => l.status === 'active');
  for (let i = 0; i < 3; i++) await db.recordEvent(hotListing.id, 'view', 'visitor' + i);
  const hb = calls.discord.length; let h = await jobs.checkHot();
  ok(h.alerts === 1 && calls.discord.length === hb + 1 && calls.discord[hb].embeds[0].title.includes(hotListing.title), 'hot item alert sent');
  h = await jobs.checkHot(); ok(h.alerts === 0, 'same hot item is not re-alerted the same day');

  section('weekly report');
  const rb = calls.discord.length; let rep = await report.deliver();
  ok(rep.discord.ok && calls.discord[rb].embeds[0].title.includes('Weekly report'), 'weekly report posted to Discord');
  rep = await report.deliver(); ok(rep.skipped, 'weekly report not sent twice in one week');
  r = await adminPost('/admin/analytics/send-report', {}, '/admin/analytics'); ok(r.status === 303 && r.loc.includes('Report'), '"send now" button forces a report');
  const text = report.toText(await report.build()); ok(text.includes('TRAFFIC') && text.includes('EBAY SALES') && text.includes('MOST VIEWED'), 'text report renders');
  r = await adminPost('/admin/integrations/discord-test', {}, '/admin/integrations'); ok(r.status === 303 && r.loc.includes('ok='), 'Discord test button');

  section('eBay account-deletion endpoint');
  const code = 'challenge123';
  r = await http('GET', `/ebay/account-deletion?challenge_code=${code}`, { anon: true });
  const want = crypto.createHash('sha256').update(code + 'v'.repeat(40) + 'https://shop.example.com/ebay/account-deletion').digest('hex');
  ok(JSON.parse(r.text).challengeResponse === want, 'challenge response matches eBay\'s formula');
  await realFetch(base + '/ebay/account-deletion', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ notification: { data: { username: 'newbuyer' } } }) });
  ok(fake.tables.ebay_orders.find(o => o.ebay_order_id === '10-2').buyer_username === '[deleted]', 'deletion notice anonymizes that buyer');

  section('account + sessions');
  const oldCookie = cookie;
  r = await adminPost('/admin/account', { current: 'correct-horse-battery', next: 'a-brand-new-password' });
  ok(r.status === 303 && r.loc === '/admin/login', 'password change signs you out');
  cookie = oldCookie; r = await http('GET', '/admin'); ok(r.status === 302, 'old session is invalid after a password change');
  cookie = ''; r = await http('POST', '/admin/login', { form: { username: 'admin', password: 'a-brand-new-password' } }); ok(r.status === 303, 'login works with the new password');

  section('Netlify function wrapper');
  const { handler } = require('../netlify/functions/server');
  const ev = (method, path, extra = {}) => ({ httpMethod: method, path: '/.netlify/functions/server' + path, rawUrl: 'https://shop.example.com' + path, headers: { host: 'shop.example.com', 'user-agent': 'Mozilla/5.0', 'x-nf-client-connection-ip': '9.9.9.9', ...(extra.headers || {}) }, queryStringParameters: extra.query || null, multiValueQueryStringParameters: null, body: extra.body || null, isBase64Encoded: false });
  let f = await handler(ev('GET', '/about'), {}); ok(f.statusCode === 200 && f.body.includes('About us'), 'GET /about through the function');
  f = await handler(ev('GET', '/consoles'), {}); ok(f.statusCode === 200, 'GET /consoles through the function');
  f = await handler(ev('POST', '/contact', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=A&email=bad&message=hi' }), {}); ok(f.statusCode === 400, 'POST /contact through the function (form body parsed)');
  f = await handler(ev('POST', '/admin/login', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=admin&password=a-brand-new-password' }), {});
  const sc = JSON.stringify(f.multiValueHeaders || f.headers);
  ok(f.statusCode === 303 && /mhr_sid=/.test(sc), 'login through the function sets the session cookie');

  section('scheduled functions');
  for (const name of ['cron-sync', 'cron-weekly']) { const m = require(`../netlify/functions/${name}`); ok(typeof m.handler === 'function', `${name} exports a handler`); }
  const cs = await require('../netlify/functions/cron-sync').handler({ body: JSON.stringify({ next_run: new Date().toISOString() }) }, {});
  ok(cs && cs.statusCode === 200, 'cron-sync runs');

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });