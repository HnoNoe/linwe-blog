const express = require('express');
const { getDb } = require('../db');

const router = express.Router();
const BOT = /bot|crawl|spider|headless|phantom|curl|wget|python-requests|python-urllib|axios|node-fetch|httpclient|preview|monitor|uptime/i;

function ensureSchema() {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      ip TEXT NOT NULL,
      ua TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_day_ip ON visits(day, ip);
  `);
  return db;
}

const db = ensureSchema();

function shanghaiDay() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return (xff || req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

router.get('/', (req, res) => {
  const day = shanghaiDay();
  const ip = clientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const real = !BOT.test(ua);

  if (real) {
    db.prepare('INSERT OR IGNORE INTO visits (day, ip, ua) VALUES (?, ?, ?)').run(day, ip, ua.slice(0, 300));
  }

  const total = db.prepare('SELECT COUNT(*) AS c FROM visits').get().c;
  const today = db.prepare('SELECT COUNT(DISTINCT ip) AS c FROM visits WHERE day = ?').get(day).c;
  const you = db.prepare('SELECT COUNT(*) AS c FROM visits WHERE ip = ?').get(ip).c;

  res.set('Cache-Control', 'no-store');
  res.json({ total, today, you, counted: real });
});

module.exports = router;
