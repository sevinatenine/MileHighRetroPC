'use strict';
// Tiny in-memory stand-in for the parts of supabase-js that lib/db.js uses, so the app can be tested without a database.
const crypto = require('crypto');
const now = () => new Date().toISOString();
let seq = 0;
const DEFAULTS = {
  admins: () => ({ id: crypto.randomUUID(), created_at: now() }),
  listings: () => ({ id: crypto.randomUUID(), category: 'console', platform: '', condition: '', description: '', image_url: '', status: 'active', price: null, sold_at: null, ebay_item_id: null, created_at: now(), updated_at: now() }),
  messages: () => ({ id: crypto.randomUUID(), topic: 'other', read: false, email_status: 'pending', email_error: null, discord_status: 'pending', created_at: now() }),
  notifications: () => ({ id: crypto.randomUUID(), body: '', link: null, read: false, created_at: now() }),
  listing_events: () => ({ id: ++seq, created_at: now() }),
  ebay_orders: () => ({ id: crypto.randomUUID(), currency: 'USD', cancelled: false, items: [], notified: false, created_at: now() }),
  settings: () => ({ updated_at: now() }),
  alert_log: () => ({ created_at: now() }),
  rate_limits: () => ({ id: ++seq, created_at: now() }),
  shipments: () => ({ id: crypto.randomUUID(), carrier: 'other', label: '', ebay_order_id: null, expected_date: null, delivered_at: null, source: 'manual', created_at: now(), updated_at: now() }),
};
const UNIQUE = { admins: ['username'], listings: ['ebay_item_id'], alert_log: ['key'], settings: ['key'], ebay_orders: ['ebay_order_id'], shipments: ['tracking_number'] };
const clone = x => JSON.parse(JSON.stringify(x));

function createFake() {
  const tables = Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, []]));

  class Q {
    constructor(t) { this.t = t; this.op = 'select'; this.filters = []; this.opts = {}; this.ret = false; this.mode = null; this.ord = null; this.lim = null; }
    select(_cols, opts) { if (this.op === 'select') this.opts = opts || {}; else this.ret = true; return this; }
    insert(p) { this.op = 'insert'; this.payload = p; return this; }
    update(p) { this.op = 'update'; this.payload = p; return this; }
    upsert(p, o) { this.op = 'upsert'; this.payload = p; this.conflict = o && o.onConflict; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.filters.push(r => r[c] === v); return this; }
    gte(c, v) { this.filters.push(r => r[c] >= v); return this; }
    lt(c, v) { this.filters.push(r => r[c] < v); return this; }
    order(c, o = {}) { this.ord = [c, o.ascending !== false]; return this; }
    limit(n) { this.lim = n; return this; }
    maybeSingle() { this.mode = 'maybe'; return this; }
    single() { this.mode = 'one'; return this; }
    then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }

    conflictsWith(row, ignore) {
      for (const col of UNIQUE[this.t] || []) {
        if (row[col] == null) continue;
        if (tables[this.t].some(r => r !== ignore && r[col] === row[col])) return true;
      }
      return false;
    }
    run() {
      const rows = tables[this.t];
      const match = r => this.filters.every(f => f(r));
      let out = [];
      if (this.op === 'select') {
        out = rows.filter(match);
        if (this.ord) { const [c, asc] = this.ord; out.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
        if (this.lim != null) out = out.slice(0, this.lim);
        if (this.opts.head) return { data: null, error: null, count: out.length };
      } else if (this.op === 'insert') {
        const row = { ...DEFAULTS[this.t](), ...this.payload };
        if (this.conflictsWith(row)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
        rows.push(row); out = [row];
      } else if (this.op === 'upsert') {
        const existing = rows.find(r => r[this.conflict] === this.payload[this.conflict]);
        if (existing) { Object.assign(existing, this.payload); out = [existing]; }
        else { const row = { ...DEFAULTS[this.t](), ...this.payload }; rows.push(row); out = [row]; }
      } else if (this.op === 'update') {
        out = rows.filter(match); out.forEach(r => Object.assign(r, this.payload));
      } else if (this.op === 'delete') {
        out = rows.filter(match);
        const keep = rows.filter(r => !match(r));
        rows.length = 0; rows.push(...keep);
      }
      const data = clone(out);
      const result = { error: null };
      if (this.mode === 'one') {
        if (data.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'expected one row' } };
        result.data = data[0];
      } else if (this.mode === 'maybe') result.data = data[0] || null;
      else result.data = (this.op === 'select' || this.ret) ? data : null;
      if (this.opts.count) result.count = out.length;
      return result;
    }
  }

  function rpc(name, args) {
    const ev = tables.listing_events.filter(e => e.created_at >= args.since && (!args.until || e.created_at < args.until));
    if (name === 'site_traffic') {
      return Promise.resolve({ error: null, data: [{
        views: ev.filter(e => e.kind === 'view').length, visitors: new Set(ev.map(e => e.visitor)).size, clicks: ev.filter(e => e.kind === 'click').length,
      }] });
    }
    const by = {};
    for (const e of ev) (by[e.listing_id] = by[e.listing_id] || []).push(e);
    return Promise.resolve({ error: null, data: Object.entries(by).map(([listing_id, es]) => ({
      listing_id, views: es.filter(e => e.kind === 'view').length,
      unique_viewers: new Set(es.filter(e => e.kind === 'view').map(e => e.visitor)).size, clicks: es.filter(e => e.kind === 'click').length,
    })) });
  }
  return { from: t => new Q(t), rpc, tables };
}
module.exports = { createFake };