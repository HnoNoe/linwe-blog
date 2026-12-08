const express = require('express');
const bcrypt = require('bcrypt');
const { getDb } = require('../db');
const { requireAdmin } = require('../middleware');

const router = express.Router();

// List all invite codes
router.get('/invites', requireAdmin, (req, res) => {
  const db = getDb();
  const codes = db.prepare(`
    SELECT ic.*, u.email as used_by_email, u.username as used_by_name
    FROM invite_codes ic
    LEFT JOIN users u ON u.id = ic.used_by
    ORDER BY ic.id DESC
  `).all();
  res.json(codes);
});

// Create new invite code
router.post('/invites', requireAdmin, (req, res) => {
  const raw = req.body.code != null ? String(req.body.code).trim() : '';
  const code = raw || Math.random().toString(36).substring(2, 10).toUpperCase();
  const db = getDb();
  try {
    db.prepare('INSERT INTO invite_codes (code) VALUES (?)').run(code);
    res.json({ code, message: '邀请码已创建' });
  } catch (e) {
    res.status(400).json({ error: '邀请码已存在' });
  }
});

// Delete invite code（仅可删除未使用的）
router.delete('/invites/:id', requireAdmin, (req, res) => {
  const db = getDb();
  const r = db.prepare('DELETE FROM invite_codes WHERE id = ? AND used = 0').run(req.params.id);
  if (r.changes === 0) return res.status(400).json({ error: '仅可删除未使用的邀请码' });
  res.json({ message: '已删除' });
});

// List users
router.get('/users', requireAdmin, (req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT id, email, username, role, verified, created_at FROM users ORDER BY id DESC').all();
  res.json(users);
});

// Create user（管理员新增用户，默认已验证可登录）
router.post('/users', requireAdmin, async (req, res) => {
  try {
    const { email, username, password, role } = req.body;
    if (!email || !username || !password) return res.status(400).json({ error: '邮箱、用户名、密码为必填' });
    if (password.length < 6) return res.status(400).json({ error: '密码至少6位' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: '邮箱格式不正确' });
    const safeRole = role === 'admin' ? 'admin' : 'friend';
    const db = getDb();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) return res.status(400).json({ error: '该邮箱已注册' });
    const passwordHash = await bcrypt.hash(password, 12);
    const result = db.prepare(
      'INSERT INTO users (email, password_hash, username, role, verified) VALUES (?, ?, ?, ?, 1)'
    ).run(email, passwordHash, username.trim(), safeRole);
    res.json({ id: result.lastInsertRowid, email, username: username.trim(), role: safeRole, message: '用户已创建' });
  } catch (err) {
    console.error('Create user error:', err);
    res.status(500).json({ error: '创建失败' });
  }
});

// Update user（改用户名、改密码、改角色，可选）
router.patch('/users/:id', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { username, password, role } = req.body;
  const db = getDb();
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  const updates = [];
  const params = [];
  if (username != null && String(username).trim() !== '') {
    updates.push('username = ?');
    params.push(String(username).trim());
  }
  if (password != null && String(password) !== '') {
    if (password.length < 6) return res.status(400).json({ error: '密码至少6位' });
    const passwordHash = await bcrypt.hash(password, 12);
    updates.push('password_hash = ?');
    params.push(passwordHash);
  }
  if (role === 'admin' || role === 'friend') {
    updates.push('role = ?');
    params.push(role);
  }
  if (updates.length === 0) return res.status(400).json({ error: '请提供新用户名、新密码或角色' });
  params.push(id);
  db.prepare('UPDATE users SET ' + updates.join(', ') + ' WHERE id = ?').run(...params);
  res.json({ message: '已更新' });
});

// Update user role
router.put('/users/:id/role', requireAdmin, (req, res) => {
  const { role } = req.body;
  if (!['admin', 'friend'].includes(role)) return res.status(400).json({ error: '无效角色' });
  const db = getDb();
  const r = db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: '用户不存在' });
  res.json({ message: '角色已更新' });
});

// Delete user
router.delete('/users/:id', requireAdmin, (req, res) => {
  const db = getDb();
  const r = db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: '用户不存在' });
  res.json({ message: '已删除' });
});

module.exports = router;
