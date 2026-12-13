'use strict';
// Discord webhook alerts. Never throws: every function resolves to { ok, error? }.
// Optional channels: DISCORD_WEBHOOK_SALES, _MESSAGES, _REPORTS, _ALERTS fall back to DISCORD_WEBHOOK_URL.

const COLORS = { sale: 0x2ecc71, message: 0x3498db, hot: 0xe67e22, report: 0x9b59b6, warn: 0xe74c3c, info: 0x95a5a6 };
const hookUrl = channel => process.env[`DISCORD_WEBHOOK_${String(channel).toUpperCase()}`] || process.env.DISCORD_WEBHOOK_URL || '';
const configured = () => Boolean(process.env.DISCORD_WEBHOOK_URL || ['SALES', 'MESSAGES', 'REPORTS', 'ALERTS'].some(c => process.env[`DISCORD_WEBHOOK_${c}`]));

function validUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)(discord|discordapp)\.com$/.test(x.hostname) && x.pathname.startsWith('/api/webhooks/');
  } catch { return false; }
}
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// Discord limits: title 256, description 4096, field name 256, field value 1024, 25 fields.
function embed({ kind = 'info', title, description, url, fields = [], footer }) {
  return {
    title: cut(title, 256),
    description: description ? cut(description, 3500) : undefined,
    url: url && /^https:\/\//.test(url) ? url : undefined,
    color: COLORS[kind] || COLORS.info,
    fields: fields.slice(0, 25).map(f => ({ name: cut(f.name, 256) || '\u200b', value: cut(f.value, 1024) || '\u200b', inline: Boolean(f.inline) })),
    footer: footer ? { text: cut(footer, 2048) } : undefined,
    timestamp: new Date().toISOString(),
  };
}

async function post(url, body, ms = 5000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
  } finally { clearTimeout(t); }
}

async function send(channel, { content, embeds = [], ping = false } = {}) {
  const url = hookUrl(channel);
  if (!url) return { ok: false, error: 'not_configured' };
  if (!validUrl(url)) return { ok: false, error: 'DISCORD_WEBHOOK_URL does not look like a Discord webhook.' };
  const pingId = /^\d{5,25}$/.test(process.env.DISCORD_MENTION_USER_ID || '') ? process.env.DISCORD_MENTION_USER_ID : '';
  const body = {
    username: 'Mile High Retro',
    content: ping && pingId ? `<@${pingId}>${content ? ' ' + cut(content, 1900) : ''}` : (content ? cut(content, 1900) : undefined),
    embeds: embeds.slice(0, 10),
    // Customer-written text ends up in these messages, so never let it trigger @everyone or role pings.
    allowed_mentions: { parse: [], users: ping && pingId ? [pingId] : [] },
  };
  try {
    let res = await post(url, body);
    if (res.status === 429) {
      const wait = Number((await res.json().catch(() => ({}))).retry_after) || 1;
      if (wait <= 2) { await new Promise(r => setTimeout(r, wait * 1000 + 100)); res = await post(url, body); }
    }
    if (res.ok) return { ok: true };
    return { ok: false, error: `Discord returned ${res.status}: ${(await res.text().catch(() => '')).slice(0, 150)}` };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'Discord timed out.' : String(e.message || e).slice(0, 200) };
  }
}

module.exports = { send, embed, configured, validUrl, COLORS };
