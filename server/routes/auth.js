const express = require('express');
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('../db');
const { sendVerificationEmail, sendResetEmail } = require('../email');

const router = express.Router();

// Register
router.post('/register', async (req, res) => {
  try {
    const { email, password, confirmPassword, inviteCode, username } = req.body;
    const code = (inviteCode && String(inviteCode).trim()) || '';

    if (!email || !password || !confirmPassword || !username) {
      return res.status(400).json({ error: '邮箱、用户名、密码和确认密码为必填' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: '两次密码不一致' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: '密码至少6位' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: '邮箱格式不正确' });
    }

    const db = getDb();

    // 有有效邀请码则为管理员，无邀请码或无效则为普通用户
    let role = 'friend';
    let invite = null;
    if (code) {
      invite = db.prepare('SELECT * FROM invite_codes WHERE code = ? AND used = 0').get(code);
      if (invite) role = 'admin';
    }

    // Check email unique
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(400).json({ error: '该邮箱已注册' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const verifyToken = uuidv4();
    const verifyExpires = Date.now() + 24 * 60 * 60 * 1000;

    const insert = db.prepare(`
      INSERT INTO users (email, password_hash, username, role, verified, verify_token, verify_expires)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const result = insert.run(email, passwordHash, username, role, 0, verifyToken, verifyExpires);

    if (invite) {
      db.prepare('UPDATE invite_codes SET used = 1, used_by = ? WHERE id = ?').run(result.lastInsertRowid, invite.id);
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    try {
      await sendVerificationEmail(email, verifyToken, baseUrl);
    } catch (mailErr) {
      // 邮件发不出去就不要留半截账号：回滚用户与邀请码，明确返回 503
      console.error('Register mail failed:', mailErr && mailErr.message);
      db.prepare('DELETE FROM users WHERE id = ?').run(result.lastInsertRowid);
      if (invite) {
        db.prepare('UPDATE invite_codes SET used = 0, used_by = NULL WHERE id = ?').run(invite.id);
      }
      return res.status(503).json({ error: '邮件服务暂时不可用，注册未完成，请稍后再试' });
    }

    res.json({ message: '注册成功！请查收验证邮件完成激活。' });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: '注册失败，请稍后重试' });
  }
});

// Verify email
router.get('/verify', (req, res) => {
  const { token } = req.query;
  if (!token) return res.redirect('/?verified=fail');

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE verify_token = ?').get(token);

  if (!user) return res.redirect('/?verified=fail');
  if (user.verify_expires < Date.now()) return res.redirect('/?verified=expired');

  db.prepare('UPDATE users SET verified = 1, verify_token = NULL, verify_expires = NULL WHERE id = ?').run(user.id);
  res.redirect('/?verified=ok');
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: '请填写邮箱和密码' });

    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return res.status(401).json({ error: '邮箱或密码错误' });

    if (!user.verified) return res.status(401).json({ error: '请先验证邮箱后再登录' });

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: '邮箱或密码错误' });

    req.session.userId = user.id;
    res.json({ message: '登录成功', user: { id: user.id, email: user.email, username: user.username, role: user.role } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: '登录失败' });
  }
});

// Logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.json({ message: '已退出登录' });
  });
});

// Get current user
router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.json({ user: null });
  }
  const db = getDb();
  const user = db.prepare('SELECT id, email, username, role FROM users WHERE id = ?').get(req.session.userId);
  res.json({ user: user || null });
});

// Resend verification email
router.post('/resend-verify', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: '请填写邮箱' });
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (user.verified) return res.status(400).json({ error: '邮箱已验证' });

    const verifyToken = uuidv4();
    const verifyExpires = Date.now() + 24 * 60 * 60 * 1000;
    db.prepare('UPDATE users SET verify_token = ?, verify_expires = ? WHERE id = ?').run(verifyToken, verifyExpires, user.id);

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    await sendVerificationEmail(email, verifyToken, baseUrl);
    res.json({ message: '验证邮件已重发' });
  } catch (err) {
    res.status(500).json({ error: '发送失败' });
  }
});

// Forgot password
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: '请填写邮箱' });
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) return res.json({ message: '如果邮箱存在，重置链接已发送' });

    const resetToken = uuidv4();
    const resetExpires = Date.now() + 60 * 60 * 1000;
    db.prepare('UPDATE users SET reset_token = ?, reset_expires = ? WHERE id = ?').run(resetToken, resetExpires, user.id);

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    await sendResetEmail(email, resetToken, baseUrl);
    res.json({ message: '如果邮箱存在，重置链接已发送' });
  } catch (err) {
    res.status(500).json({ error: '发送失败' });
  }
});

// Reset password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, password, confirmPassword } = req.body;
    if (!token || !password || !confirmPassword) return res.status(400).json({ error: '参数不完整' });
    if (password !== confirmPassword) return res.status(400).json({ error: '两次密码不一致' });
    if (password.length < 6) return res.status(400).json({ error: '密码至少6位' });

    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE reset_token = ?').get(token);
    if (!user || user.reset_expires < Date.now()) return res.status(400).json({ error: '重置链接无效或已过期' });

    const passwordHash = await bcrypt.hash(password, 12);
    db.prepare('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires = NULL WHERE id = ?').run(passwordHash, user.id);
    res.json({ message: '密码重置成功，请重新登录' });
  } catch (err) {
    res.status(500).json({ error: '重置失败' });
  }
});

module.exports = router;
