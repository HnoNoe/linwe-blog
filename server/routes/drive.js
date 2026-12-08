const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');

const router = express.Router();
const BASE_DIR = path.join(__dirname, '../../uploads/drive');

/** 修复 multipart 中中文文件名被误解析为 Latin-1 导致的乱码 */
function decodeFilename(raw) {
  if (!raw || typeof raw !== 'string') return raw || '';
  try {
    const buf = Buffer.from(raw, 'latin1');
    if (buf.length === 0) return raw;
    const decoded = buf.toString('utf8');
    if (decoded && /[\u4e00-\u9fff]/.test(decoded)) return decoded;
  } catch (e) {}
  return raw;
}

function ensureBaseDir() {
  if (!fs.existsSync(BASE_DIR)) fs.mkdirSync(BASE_DIR, { recursive: true });
}
ensureBaseDir();

function sanitizeSegment(name) {
  return (name || '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\.\./g, '_')
    .trim() || 'unnamed';
}

function getFullPath(physicalPath) {
  if (!physicalPath || physicalPath === '.') return BASE_DIR;
  return path.join(BASE_DIR, physicalPath);
}

// 获取文件夹树（注册用户可看）
router.get('/folders', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db.prepare(
    'SELECT id, parent_id, name, physical_path, sort_order, created_at FROM drive_folders ORDER BY (CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END), parent_id, sort_order, id'
  ).all();
  const byParent = new Map();
  byParent.set(null, []);
  rows.forEach((r) => {
    const list = byParent.get(r.parent_id) || [];
    list.push(r);
    byParent.set(r.parent_id, list);
  });
  function buildTree(pid) {
    return (byParent.get(pid) || []).map((f) => ({
      ...f,
      children: buildTree(f.id),
    }));
  }
  res.json(buildTree(null));
});

// 新建文件夹（管理员），创建真实物理子目录
router.post('/folders', requireAdmin, (req, res) => {
  const { parent_id, name } = req.body;
  const segment = sanitizeSegment(name);
  if (!segment) return res.status(400).json({ error: '文件夹名称无效' });
  const db = getDb();
  const parentId = parent_id == null || parent_id === '' ? null : parseInt(parent_id, 10);
  let physicalPath = '.';
  let sortOrder = 0;
  if (parentId) {
    const parent = db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(parentId);
    if (!parent) return res.status(404).json({ error: '父文件夹不存在' });
    physicalPath = parent.physical_path === '.' ? segment : parent.physical_path + path.sep + segment;
  } else {
    physicalPath = segment;
  }
  if (physicalPath === '.') return res.status(400).json({ error: '文件夹名称无效' });
  const fullPath = getFullPath(physicalPath);
  if (fs.existsSync(fullPath)) return res.status(400).json({ error: '该路径已存在' });
  const maxOrder = db.prepare(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM drive_folders WHERE parent_id IS ?'
  ).get(parentId === null ? null : parentId);
  sortOrder = maxOrder.next;
  fs.mkdirSync(fullPath, { recursive: true });
  const result = db.prepare(
    'INSERT INTO drive_folders (parent_id, name, physical_path, sort_order) VALUES (?, ?, ?, ?)'
  ).run(parentId, name.trim(), physicalPath, sortOrder);
  res.json({ id: result.lastInsertRowid, name: name.trim(), physical_path: physicalPath, message: '已创建' });
});

// 重命名文件夹（管理员），重命名物理目录
router.patch('/folders/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const { name } = req.body;
  const segment = sanitizeSegment(name);
  if (!segment) return res.status(400).json({ error: '文件夹名称无效' });
  const db = getDb();
  const folder = db.prepare('SELECT id, parent_id, physical_path, name FROM drive_folders WHERE id = ?').get(id);
  if (!folder) return res.status(404).json({ error: '文件夹不存在' });
  const parent = folder.parent_id
    ? db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(folder.parent_id)
    : null;
  const newPhysicalPath = parent
    ? (parent.physical_path === '.' ? segment : parent.physical_path + path.sep + segment)
    : segment;
  const oldFull = getFullPath(folder.physical_path);
  const newFull = getFullPath(newPhysicalPath);
  if (oldFull !== newFull && fs.existsSync(newFull)) return res.status(400).json({ error: '目标路径已存在' });
  if (fs.existsSync(oldFull)) fs.renameSync(oldFull, newFull);
  db.prepare('UPDATE drive_folders SET name = ?, physical_path = ? WHERE id = ?').run(name.trim(), newPhysicalPath, id);
  res.json({ message: '已更新' });
});

// 删除文件夹（管理员），递归删除物理目录
router.delete('/folders/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (id === 1) return res.status(400).json({ error: '不能删除根目录' });
  const db = getDb();
  const folder = db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(id);
  if (!folder) return res.status(404).json({ error: '文件夹不存在' });
  const fullPath = getFullPath(folder.physical_path);
  if (fs.existsSync(fullPath)) {
    fs.rmSync(fullPath, { recursive: true });
  }
  db.prepare('DELETE FROM drive_folders WHERE id = ?').run(id);
  res.json({ message: '已删除' });
});

// 列出某文件夹下的文件（注册用户可看）
router.get('/files', requireAuth, (req, res) => {
  const folderId = parseInt(req.query.folder_id, 10);
  if (!folderId) return res.status(400).json({ error: '缺少 folder_id' });
  const db = getDb();
  const folder = db.prepare('SELECT id FROM drive_folders WHERE id = ?').get(folderId);
  if (!folder) return res.status(404).json({ error: '文件夹不存在' });
  const files = db.prepare(
    'SELECT id, folder_id, original_name, stored_name, file_size, uploaded_at, download_count, estimated_seconds FROM drive_files WHERE folder_id = ? ORDER BY uploaded_at DESC'
  ).all(folderId);
  res.json(files);
});

// 上传文件（管理员）：先存到根目录，再在路由里按 folder_id 移动到目标文件夹（避免 multipart 中 req.body 未就绪）
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, BASE_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '';
    const base = Date.now() + '-' + Math.round(Math.random() * 1e6);
    cb(null, base + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});

router.post('/files', requireAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择文件' });
  const folderId = parseInt(req.body.folder_id, 10);
  if (!folderId || isNaN(folderId)) return res.status(400).json({ error: '缺少 folder_id' });
  const db = getDb();
  const folder = db.prepare('SELECT id, physical_path FROM drive_folders WHERE id = ?').get(folderId);
  if (!folder) return res.status(404).json({ error: '文件夹不存在' });
  const targetDir = getFullPath(folder.physical_path);
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
  const srcPath = req.file.path;
  const destPath = path.join(targetDir, req.file.filename);
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
    return res.status(500).json({ error: '保存文件失败' });
  }
  const originalName = decodeFilename(req.file.originalname);
  const fileSize = req.file.size;
  const estimatedSeconds = Math.max(1, Math.ceil(fileSize / (2 * 1024 * 1024))); // 约 2MB/s
  const result = db.prepare(
    'INSERT INTO drive_files (folder_id, original_name, stored_name, file_size, estimated_seconds) VALUES (?, ?, ?, ?, ?)'
  ).run(folderId, originalName, req.file.filename, fileSize, estimatedSeconds);
  res.json({
    id: result.lastInsertRowid,
    original_name: originalName,
    file_size: fileSize,
    estimated_seconds: estimatedSeconds,
    message: '上传成功',
  });
});

// 下载文件（注册用户），并增加下载量
router.get('/files/:id/download', requireAuth, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const db = getDb();
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) return res.status(404).json({ error: '文件不存在' });
  const folder = db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(file.folder_id);
  if (!folder) return res.status(404).json({ error: '文件夹不存在' });
  const filePath = path.join(getFullPath(folder.physical_path), file.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件已丢失' });
  db.prepare('UPDATE drive_files SET download_count = download_count + 1 WHERE id = ?').run(id);
  const downloadName = decodeFilename(file.original_name);
  res.setHeader('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(downloadName) + '\'');
  res.sendFile(path.resolve(filePath), (err) => {
    if (err && !res.headersSent) res.status(500).json({ error: '下载失败' });
  });
});

// 删除文件（管理员）
router.delete('/files/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const db = getDb();
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) return res.status(404).json({ error: '文件不存在' });
  const folder = db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(file.folder_id);
  if (folder) {
    const filePath = path.join(getFullPath(folder.physical_path), file.stored_name);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  db.prepare('DELETE FROM drive_files WHERE id = ?').run(id);
  res.json({ message: '已删除' });
});

module.exports = router;
