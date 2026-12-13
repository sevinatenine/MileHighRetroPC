'use strict';
// Create (or reset the password of) an admin account.
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-admin.js <username> <password>
const db = require('../lib/db');
const auth = require('../lib/auth');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'x'.repeat(32); // not used here, but auth.js asks for it

(async () => {
  const [username, password] = process.argv.slice(2);
  if (!username || !password || password.length < 10) { console.error('Usage: node scripts/create-admin.js <username> <password (10+ chars)>'); process.exit(1); }
  const existing = await db.adminByUsername(username);
  if (existing) { await db.setAdminPassword(existing.id, auth.hashPassword(password)); console.log(`Password reset for "${username}".`); }
  else { await db.createAdmin(username, auth.hashPassword(password)); console.log(`Created admin "${username}".`); }
})().catch(e => { console.error(e.message); process.exit(1); });
