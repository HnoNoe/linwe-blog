const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, '../../uploads/pdfs');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e6);
    cb(null, unique + '.pdf');
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('只允许上传PDF文件'));
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// List PDFs（未登录也可查看精选文字）
router.get('/', (req, res) => {
  const db = getDb();
  const pdfs = db.prepare('SELECT id, title, original_name, file_size, uploaded_at FROM pdfs ORDER BY uploaded_at DESC').all();
  res.json(pdfs);
});

// Upload PDF (admin only)
router.post('/', requireAdmin, upload.single('pdf'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择PDF文件' });
    const title = req.body.title || req.file.originalname.replace(/\.pdf$/i, '');
    const db = getDb();
    const result = db.prepare(
      'INSERT INTO pdfs (title, filename, original_name, file_size) VALUES (?, ?, ?, ?)'
    ).run(title, req.file.filename, req.file.originalname, req.file.size);
    res.json({ id: result.lastInsertRowid, message: 'PDF上传成功' });
  } catch (err) {
    res.status(500).json({ error: '上传失败' });
  }
});

// Serve/view PDF（未登录也可查看）
router.get('/:id/view', (req, res) => {
  const db = getDb();
  const pdf = db.prepare('SELECT * FROM pdfs WHERE id = ?').get(req.params.id);
  if (!pdf) return res.status(404).json({ error: '文件不存在' });
  const filePath = path.join(UPLOAD_DIR, pdf.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件已丢失' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(pdf.original_name)}"`);
  res.sendFile(filePath);
});

// Download PDF
router.get('/:id/download', requireAuth, (req, res) => {
  const db = getDb();
  const pdf = db.prepare('SELECT * FROM pdfs WHERE id = ?').get(req.params.id);
  if (!pdf) return res.status(404).json({ error: '文件不存在' });
  const filePath = path.join(UPLOAD_DIR, pdf.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件已丢失' });
  res.download(filePath, pdf.original_name);
});

// Delete PDF (admin only)
router.delete('/:id', requireAdmin, (req, res) => {
  const db = getDb();
  const pdf = db.prepare('SELECT * FROM pdfs WHERE id = ?').get(req.params.id);
  if (!pdf) return res.status(404).json({ error: '不存在' });
  const filePath = path.join(UPLOAD_DIR, pdf.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  db.prepare('DELETE FROM pdfs WHERE id = ?').run(req.params.id);
  res.json({ message: '已删除' });
});

// Update title (admin only)
router.put('/:id', requireAdmin, (req, res) => {
  const { title } = req.body;
  if (!title) return res.status(400).json({ error: '标题不能为空' });
  const db = getDb();
  db.prepare('UPDATE pdfs SET title = ? WHERE id = ?').run(title, req.params.id);
  res.json({ message: '已更新' });
});

module.exports = router;
