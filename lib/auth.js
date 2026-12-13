'use strict';
// Stateless auth for serverless: sessions are HMAC-signed cookies (no server memory needed).
const crypto = require('crypto');

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET must be set to a random string of 32+ characters.');
  return s;
}
const sign = str => crypto.createHmac('sha256', secret()).update(str).digest('base64url');
function pack(obj) { const p = Buffer.from(JSON.stringify(obj)).toString('base64url'); return `${p}.${sign(p)}`; }
function unpack(token) {
  const [p, s] = String(token || '').split('.');
  if (!p || !s) return null;
  const want = Buffer.from(sign(p)), got = Buffer.from(s);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return null; }
}

// ---------- passwords (same scrypt format as the original app, so old hashes still work) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}
// Changes whenever the password changes, so changing it signs out every other session.
const pwVersion = hash => crypto.createHash('sha256').update(String(hash)).digest('hex').slice(0, 12);

// ---------- sessions ----------
const COOKIE = 'mhr_sid';
const TTL = 8 * 60 * 60 * 1000;
const secure = () => (process.env.NETLIFY_DEV ? '' : '; Secure');

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* skip bad cookie */ } }
  }
  return out;
}
function createSession(res, admin) {
  const tok = pack({ a: admin.id, v: pwVersion(admin.password_hash), c: crypto.randomBytes(24).toString('hex'), e: Date.now() + TTL });
  res.setHeader('Set-Cookie', `${COOKIE}=${tok}; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}${secure()}`);
}
function getSession(req) {
  const s = unpack(parseCookies(req.headers.cookie)[COOKIE]);
  if (!s || !s.a || !s.c || s.e < Date.now()) return null;
  return { adminId: s.a, pwv: s.v, csrf: s.c };
}
function destroySession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`);
}
function checkCsrf(req, session) {
  const sent = Buffer.from(String(req.body && req.body._csrf || ''));
  const real = Buffer.from(session.csrf);
  return sent.length === real.length && crypto.timingSafeEqual(sent, real);
}

// ---------- short-lived signed tokens (eBay OAuth "state") ----------
const makeState = (adminId, ttlMs = 15 * 60 * 1000) => pack({ n: crypto.randomBytes(12).toString('hex'), a: adminId, e: Date.now() + ttlMs });
function checkState(token, adminId) { const s = unpack(token); return Boolean(s && s.a === adminId && s.e > Date.now()); }

// ---------- encrypt secrets at rest (the eBay refresh token) ----------
const dataKey = () => crypto.createHash('sha256').update('mhr-data-key:' + secret()).digest();
function seal(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', dataKey(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}
function open(blob) {
  const [v, iv, tag, ct] = String(blob || '').split('.');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

// ---------- request helpers ----------
function clientIp(req) {
  return String(req.headers['x-nf-client-connection-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || 'unknown').trim();
}
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|monitor|uptime|curl|wget|python-requests|go-http/i;
const isBot = req => BOT.test(String(req.headers['user-agent'] || '')) || !req.headers['user-agent'];
// Daily-rotating salted hash: lets us count unique visitors without storing IPs.
function visitorHash(req) {
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHash('sha256').update([clientIp(req), req.headers['user-agent'] || '', day, secret()].join('|')).digest('hex').slice(0, 32);
}

module.exports = {
  hashPassword, verifyPassword, pwVersion, createSession, getSession, destroySession, checkCsrf,
  makeState, checkState, seal, open, clientIp, isBot, visitorHash,
};
