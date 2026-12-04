'use strict';
const crypto = require('crypto');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

const COOKIE = 'mhr_sid';
const TTL = 8 * 60 * 60 * 1000;
const sessions = new Map(); // sid -> { adminId, csrf, expires }

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(res, adminId) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, { adminId, csrf: crypto.randomBytes(24).toString('hex'), expires: Date.now() + TTL });
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${sid}; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}${secure}`);
}

function getSession(req) {
  const sid = parseCookies(req.headers.cookie)[COOKIE];
  const s = sid && sessions.get(sid);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(sid); return null; }
  s.sid = sid;
  return s;
}

function destroySession(req, res) {
  const s = getSession(req);
  if (s) sessions.delete(s.sid);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/admin; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function checkCsrf(req, session) {
  const sent = Buffer.from(String(req.body && req.body._csrf || ''));
  const real = Buffer.from(session.csrf);
  return sent.length === real.length && crypto.timingSafeEqual(sent, real);
}

// In-memory sliding-window limiter: allow `max` hits per `windowMs` per key.
const hits = new Map();
function limit(key, max, windowMs) {
  const t = Date.now();
  const list = (hits.get(key) || []).filter(x => t - x < windowMs);
  if (list.length >= max) { hits.set(key, list); return false; }
  list.push(t);
  hits.set(key, list);
  return true;
}
setInterval(() => {
  const t = Date.now();
  for (const [k, v] of hits) if (!v.some(x => t - x < 3600e3)) hits.delete(k);
  for (const [k, s] of sessions) if (s.expires < t) sessions.delete(k);
}, 10 * 60 * 1000).unref();

module.exports = { hashPassword, verifyPassword, createSession, getSession, destroySession, checkCsrf, limit };
