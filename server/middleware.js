const { getDb } = require('./db');

function requireAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: '请先登录' });
  }
  const db = getDb();
  const user = db.prepare('SELECT id, email, username, role FROM users WHERE id = ?').get(req.session.userId);
  if (!user) {
    req.session.destroy();
    return res.status(401).json({ error: '用户不存在' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: '权限不足' });
    }
    next();
  });
}

function optionalAuth(req, res, next) {
  if (!req.session || !req.session.userId) {
    req.user = null;
    return next();
  }
  const db = getDb();
  const user = db.prepare('SELECT id, email, username, role FROM users WHERE id = ?').get(req.session.userId);
  req.user = user || null;
  next();
}

module.exports = { requireAuth, requireAdmin, optionalAuth };
