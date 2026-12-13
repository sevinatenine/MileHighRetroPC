'use strict';
// One-time import of the old data/db.json (admins, listings, messages, notifications) into Supabase.
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-json.js [path/to/db.json]
// Safe to re-run: listings with an eBay item number that already exist are skipped, and admins are matched by username.
const fs = require('fs');
const path = require('path');
const db = require('../lib/db');
const { ebayItemId } = require('../lib/html');

async function run(data) {
  const out = { admins: 0, listings: 0, messages: 0, notifications: 0, skipped: 0 };
  const sb = db.sb();

  for (const a of data.admins || []) {
    if (await db.adminByUsername(a.username)) { out.skipped++; continue; }
    const r = await sb.from('admins').insert({ username: a.username, password_hash: a.passwordHash, created_at: a.createdAt });
    if (r.error) throw new Error('admin: ' + r.error.message);
    out.admins++;
  }
  for (const l of data.listings || []) {
    const itemId = ebayItemId(l.ebayUrl);
    if (itemId && await db.listingByEbayItem(itemId)) { out.skipped++; continue; }
    const r = await sb.from('listings').insert({
      title: l.title, category: l.category || 'console', platform: l.platform || '', condition: l.condition || '',
      description: l.description || '', image_url: l.imageUrl || '', ebay_url: l.ebayUrl, ebay_item_id: itemId,
      status: l.status || 'active', price: l.price ?? null, sold_at: l.status === 'sold' ? (l.updatedAt || null) : null,
      created_at: l.createdAt, updated_at: l.updatedAt || l.createdAt,
    });
    if (r.error) throw new Error(`listing "${l.title}": ${r.error.message}`);
    out.listings++;
  }
  for (const m of data.messages || []) {
    const r = await sb.from('messages').insert({
      name: m.name, email: m.email, topic: m.topic || 'other', message: m.message, read: Boolean(m.read),
      email_status: m.emailStatus || 'sent', email_error: m.emailError || null, created_at: m.createdAt,
    });
    if (r.error) throw new Error('message: ' + r.error.message);
    out.messages++;
  }
  // Old notification links point at old message ids, which no longer exist, so import them as plain history.
  for (const n of data.notifications || []) {
    const r = await sb.from('notifications').insert({ type: n.type, title: n.title, body: n.body || '', link: null, read: Boolean(n.read), created_at: n.createdAt });
    if (r.error) throw new Error('notification: ' + r.error.message);
    out.notifications++;
  }
  return out;
}

if (require.main === module) {
  const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'data', 'db.json'));
  if (!fs.existsSync(file)) { console.error(`Cannot find ${file}. Pass the path to your old db.json.`); process.exit(1); }
  run(JSON.parse(fs.readFileSync(file, 'utf8')))
    .then(o => { console.log('Imported:', o); })
    .catch(e => { console.error('Import failed:', e.message); process.exit(1); });
}
module.exports = { run };
