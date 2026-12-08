const express = require('express');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');

const router = express.Router();

// List tools（未登录也可查看与使用）
router.get('/', (req, res) => {
  const db = getDb();
  const tools = db.prepare('SELECT * FROM tools ORDER BY sort_order ASC, id ASC').all();
  res.json(tools);
});

// Add tool (admin only)
router.post('/', requireAdmin, (req, res) => {
  const { name, url, sort_order } = req.body;
  if (!name || !url) return res.status(400).json({ error: '名称和链接必填' });

  // Auto-fetch favicon
  let iconUrl = null;
  try {
    const urlObj = new URL(url);
    iconUrl = `https://www.google.com/s2/favicons?sz=64&domain=${urlObj.hostname}`;
  } catch (e) {}

  const db = getDb();
  const result = db.prepare(
    'INSERT INTO tools (name, url, icon_url, sort_order) VALUES (?, ?, ?, ?)'
  ).run(name, url, iconUrl, sort_order || 0);
  res.json({ id: result.lastInsertRowid, message: '工具已添加' });
});

// Update tool (admin only)
router.put('/:id', requireAdmin, (req, res) => {
  const { name, url, sort_order } = req.body;
  if (!name || !url) return res.status(400).json({ error: '名称和链接必填' });

  let iconUrl = null;
  try {
    const urlObj = new URL(url);
    iconUrl = `https://www.google.com/s2/favicons?sz=64&domain=${urlObj.hostname}`;
  } catch (e) {}

  const db = getDb();
  db.prepare('UPDATE tools SET name = ?, url = ?, icon_url = ?, sort_order = ? WHERE id = ?')
    .run(name, url, iconUrl, sort_order || 0, req.params.id);
  res.json({ message: '已更新' });
});

// Delete tool (admin only)
router.delete('/:id', requireAdmin, (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM tools WHERE id = ?').run(req.params.id);
  res.json({ message: '已删除' });
});

module.exports = router;
