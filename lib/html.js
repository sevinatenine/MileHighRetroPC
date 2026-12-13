'use strict';
// Tiny auto-escaping template helper: html`<p>${userText}</p>` escapes userText;
// nested html`` results and raw() pass through untouched.
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = s => new Raw(String(s));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

function toStr(v) {
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(toStr).join('');
  if (v === false || v == null) return '';
  return esc(v);
}
function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += toStr(vals[i]) + strings[i + 1];
  return new Raw(out);
}

const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = iso => new Date(iso).toLocaleString('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.TZ_DISPLAY || 'America/Denver',
});

// Listings may only forward to real eBay domains over https.
function isEbayUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)(ebay\.[a-z]{2,3}(\.[a-z]{2})?)$/.test(x.hostname);
  } catch { return false; }
}
function isHttpsUrl(u) {
  try { return new URL(u).protocol === 'https:'; } catch { return false; }
}

// eBay item number from /itm/123456789012 or /itm/some-title/123456789012 links.
function ebayItemId(u) {
  try {
    const m = new URL(u).pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,14})(?:\/|$)/);
    return m ? m[1] : null;
  } catch { return null; }
}

module.exports = { html, raw, esc, money, fmtDate, isEbayUrl, isHttpsUrl, ebayItemId };
