require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');

// Ensure directories exist
['uploads/pdfs', 'uploads/music', 'uploads/music/covers', 'uploads/drive', 'data'].forEach(dir => {
  const fullPath = path.join(__dirname, '..', dir);
  if (!fs.existsSync(fullPath)) fs.mkdirSync(fullPath, { recursive: true });
});

// GitHub Webhook：必须在 body 解析之前挂载（HMAC 需要原始 body）
app.use('/api/deploy', require('./routes/deploy'));

// 安全响应头（全站；CSP 已按当前内联脚本/样式放宽）
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    + "img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'; "
    + "object-src 'none'; base-uri 'self'; form-action 'self'");
  next();
});

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Session
app.use(session({
  store: new SQLiteStore({ db: 'sessions.db', dir: path.join(__dirname, '../data') }),
  secret: process.env.SESSION_SECRET || 'change-this-secret-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    sameSite: 'lax',
  },
}));

// Static files
app.use(express.static(path.join(__dirname, '../public')));

// API Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/home', require('./routes/home'));
app.use('/api/pdfs', require('./routes/pdfs'));
app.use('/api/music', require('./routes/music'));
app.use('/api/tools', require('./routes/tools'));
app.use('/api/drive', require('./routes/drive'));
app.use('/api/admin/cv', require('./routes/cv'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/visits', require('./routes/visits'));

// 打包版本号（部署到服务器后可复制核对）
const pkg = require('../package.json');
app.get('/api/version', (req, res) => {
  res.json({ version: pkg.version, name: pkg.name });
});

// SPA fallback - all non-API routes serve index.html
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
    // 未匹配的 API/静态上传路径：明确 404，别让 nginx 等到超时
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: err.message || '服务器错误' });
});

app.listen(PORT, () => {
  console.log(`✨ 博客服务器运行在 http://localhost:${PORT}`);
  console.log(`环境: ${process.env.NODE_ENV || 'development'}`);
});
