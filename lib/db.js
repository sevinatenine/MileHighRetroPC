'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Flat JSON store. Fine for a small shop; swap for SQLite later if it grows.
const DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');
const empty = () => ({ admins: [], listings: [], messages: [], notifications: [] });
let data = empty();

function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE); // atomic replace so a crash can't half-write the file
}

function load() {
  fs.mkdirSync(DIR, { recursive: true });
  try {
    data = { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    data = empty();
    save();
  }
}

const id = () => crypto.randomBytes(6).toString('hex');
const now = () => new Date().toISOString();

function notify(type, title, body, link) {
  data.notifications.unshift({ id: id(), type, title, body, link, read: false, createdAt: now() });
  data.notifications.length = Math.min(data.notifications.length, 500);
}

module.exports = { load, save, id, now, notify, get: () => data };
