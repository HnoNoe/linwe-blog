const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { requireAdmin } = require('../middleware');

const CV_DIR = process.env.CV_DIR || '/var/www/cv';
const DATA = path.join(CV_DIR, 'data.json');
const PHOTO = path.join(CV_DIR, 'photo.png');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

function checkPassword(input) {
  const expected = process.env.CV_GATE_PASSWORD || '';
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function requireCvGate(req, res, next) {
  requireAdmin(req, res, () => {
    if (!req.session.cvGate) {
      return res.status(403).json({ error: '请先输入简历编辑密码' });
    }
    next();
  });
}

const router = express.Router();

router.post('/unlock', requireAdmin, (req, res) => {
  if (!process.env.CV_GATE_PASSWORD || !checkPassword(req.body && req.body.password)) {
    return res.status(403).json({ error: '密码错误' });
  }
  req.session.cvGate = true;
  res.json({ ok: true });
});

router.get('/', requireCvGate, (req, res) => {
  try {
    if (!fs.existsSync(DATA)) return res.json({});
    res.json(JSON.parse(fs.readFileSync(DATA, 'utf8')));
  } catch (e) {
    res.status(500).json({ error: '读取失败' });
  }
});

router.put('/', requireCvGate, (req, res) => {
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ error: '无效数据' });
  }
  const body = { ...req.body };
  delete body.photo;
  body.photo = 'photo.png?v=' + Date.now();
  try {
    fs.mkdirSync(CV_DIR, { recursive: true });
    fs.writeFileSync(DATA, JSON.stringify(body, null, 2));
    res.json({ ok: true, photo: body.photo });
  } catch (e) {
    res.status(500).json({ error: '保存失败' });
  }
});

router.post('/photo', requireCvGate, upload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '没有文件' });
  try {
    fs.mkdirSync(CV_DIR, { recursive: true });
    fs.writeFileSync(PHOTO, req.file.buffer);
    res.json({ ok: true, photo: 'photo.png?v=' + Date.now() });
  } catch (e) {
    res.status(500).json({ error: '上传失败' });
  }
});

module.exports = router;
