const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');
const U = require('../lib/drive-utils');

const router = express.Router();
const db = getDb();
U.initSchema(db);

const ROOT_ID = 1;
const MAX_FILE_SIZE = 1024 * 1024 * 1024; // 1GB

/** 同步处理器统一错误出口 */
function handle(fn) {
  return (req, res) => {
    try {
      fn(req, res);
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      if (status >= 500) console.error('[drive]', err);
      res.status(status).json({ error: (err && err.message) || '服务器错误' });
    }
  };
}

function toId(value) {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** parent_id 归一化：空/0/非法 -> 根目录 1 */
function normParent(value) {
  if (value === undefined || value === null || value === '') return ROOT_ID;
  const n = toId(value);
  if (!n) throw U.httpError(400, '非法的 parent_id');
  return n;
}

function getFolder(id) {
  return db.prepare('SELECT id, parent_id, name, physical_path, sort_order, created_at FROM drive_folders WHERE id = ?').get(id);
}

function requireFolder(id) {
  const folder = getFolder(id);
  if (!folder) throw U.httpError(404, '文件夹不存在');
  return folder;
}

function childPath(parent, name) {
  return parent.physical_path === '.' ? name : parent.physical_path + '/' + name;
}

/** 同一父目录下是否已有同名文件夹（根目录 id=1 排除） */
function folderNameExists(parentId, name, excludeId) {
  const row = db.prepare(
    'SELECT id FROM drive_folders WHERE id <> 1 AND COALESCE(parent_id, 1) = ? AND name = ? AND id <> ?'
  ).get(parentId, name, excludeId || 0);
  return !!row;
}

function fileNameExists(folderId, name, excludeId) {
  const row = db.prepare(
    'SELECT id FROM drive_files WHERE folder_id = ? AND original_name = ? AND id <> ?'
  ).get(folderId, name, excludeId || 0);
  return !!row;
}

function isSelfOrDescendant(candidateParentId, folderId) {
  let cur = candidateParentId;
  const guard = new Set();
  while (cur && cur !== ROOT_ID) {
    if (cur === folderId) return true;
    if (guard.has(cur)) return true;
    guard.add(cur);
    const row = db.prepare('SELECT parent_id FROM drive_folders WHERE id = ?').get(cur);
    if (!row) break;
    cur = row.parent_id || ROOT_ID;
  }
  return cur === folderId;
}

/** 文件夹递归统计（含子目录），返回 id -> {file_count, total_size} */
function folderStats() {
  const rows = db.prepare('SELECT id, parent_id FROM drive_folders').all();
  const direct = new Map();
  db.prepare('SELECT folder_id, COUNT(*) AS c, COALESCE(SUM(file_size), 0) AS s FROM drive_files GROUP BY folder_id').all()
    .forEach((r) => direct.set(r.folder_id, { c: Number(r.c), s: Number(r.s) }));

  const childrenOf = new Map();
  rows.forEach((r) => {
    const parent = r.id === ROOT_ID ? null : (r.parent_id || ROOT_ID);
    if (parent == null) return;
    if (!childrenOf.has(parent)) childrenOf.set(parent, []);
    childrenOf.get(parent).push(r.id);
  });

  const memo = new Map();
  function calc(id, seen) {
    if (memo.has(id)) return memo.get(id);
    if (seen.has(id)) return { file_count: 0, total_size: 0 };
    seen.add(id);
    const d = direct.get(id) || { c: 0, s: 0 };
    let count = d.c;
    let size = d.s;
    (childrenOf.get(id) || []).forEach((childId) => {
      const sub = calc(childId, seen);
      count += sub.file_count;
      size += sub.total_size;
    });
    const out = { file_count: count, total_size: size };
    memo.set(id, out);
    return out;
  }
  const result = new Map();
  rows.forEach((r) => result.set(r.id, calc(r.id, new Set())));
  return result;
}

function serializeFolder(row, stats) {
  const s = stats.get(row.id) || { file_count: 0, total_size: 0 };
  return {
    id: row.id,
    parent_id: row.parent_id,
    name: row.name,
    physical_path: row.physical_path,
    sort_order: row.sort_order,
    created_at: row.created_at,
    file_count: s.file_count,
    total_size: s.total_size,
  };
}

function serializeFile(row) {
  return {
    id: row.id,
    folder_id: row.folder_id,
    original_name: row.original_name,
    file_size: row.file_size,
    uploaded_at: row.uploaded_at,
    download_count: row.download_count,
    estimated_seconds: row.estimated_seconds,
    mime: U.mimeOf(row),
  };
}

// ═══════════════════════════════════════════
// 文件夹：读取
// ═══════════════════════════════════════════

// 旧接口：返回嵌套树（兼容现有前端），节点额外带 file_count/total_size
router.get('/folders', requireAuth, handle((req, res) => {
  const rows = db.prepare(
    'SELECT id, parent_id, name, physical_path, sort_order, created_at FROM drive_folders ORDER BY sort_order, id'
  ).all();
  const stats = folderStats();
  const byParent = new Map();
  rows.forEach((r) => {
    const parent = r.id === ROOT_ID ? null : (r.parent_id || ROOT_ID);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(r);
  });
  const seen = new Set();
  function build(parentId) {
    return (byParent.get(parentId) || [])
      .filter((r) => !seen.has(r.id))
      .map((r) => {
        seen.add(r.id);
        return Object.assign(serializeFolder(r, stats), { children: build(r.id) });
      });
  }
  res.json(build(null));
}));

// 新接口：扁平数组，每项带 file_count/total_size（含子树）
router.get('/tree', requireAuth, handle((req, res) => {
  const rows = db.prepare(
    'SELECT id, parent_id, name, physical_path, sort_order, created_at FROM drive_folders ORDER BY sort_order, id'
  ).all();
  const stats = folderStats();
  const list = rows.map((r) => serializeFolder(r, stats));
  const totalFiles = db.prepare('SELECT COUNT(*) AS c FROM drive_files').get().c;
  const totalSize = db.prepare('SELECT COALESCE(SUM(file_size), 0) AS s FROM drive_files').get().s;
  res.setHeader('X-Drive-File-Count', String(totalFiles));
  res.setHeader('X-Drive-Total-Size', String(totalSize));
  res.json(list);
}));

router.get('/usage', requireAuth, handle((req, res) => {
  res.json(U.getUsage(db));
}));

// ═══════════════════════════════════════════
// 文件夹：写操作
// ═══════════════════════════════════════════

router.post('/folders', requireAdmin, handle((req, res) => {
  const parentId = normParent(req.body.parent_id);
  const parent = requireFolder(parentId);
  const name = U.sanitizeSegment(req.body.name);
  if (!name || name === '.' || name === '..') throw U.httpError(400, '文件夹名称无效');
  if (folderNameExists(parentId, name)) throw U.httpError(400, '同级已存在同名文件夹');

  const physicalPath = childPath(parent, name);
  const fullPath = U.resolveDrivePath(physicalPath);
  if (fs.existsSync(fullPath)) throw U.httpError(400, '该路径已存在');

  const maxOrder = db.prepare(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM drive_folders WHERE COALESCE(parent_id, 1) = ?'
  ).get(parentId).next;

  fs.mkdirSync(fullPath, { recursive: true });
  try {
    const result = db.prepare(
      'INSERT INTO drive_folders (parent_id, name, physical_path, sort_order) VALUES (?, ?, ?, ?)'
    ).run(parentId, name, physicalPath, maxOrder);
    res.json({ id: result.lastInsertRowid, name, parent_id: parentId, physical_path: physicalPath, message: '已创建' });
  } catch (err) {
    try { fs.rmSync(fullPath, { recursive: true, force: true }); } catch (e) {}
    throw err;
  }
}));

function updateFolder(req, res) {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件夹 id');
  if (id === ROOT_ID) throw U.httpError(400, '不能修改根目录');
  const folder = requireFolder(id);

  const nameProvided = req.body && req.body.name !== undefined;
  const parentProvided = req.body && req.body.parent_id !== undefined;
  const newName = nameProvided ? U.sanitizeSegment(req.body.name) : folder.name;
  if (!newName || newName === '.' || newName === '..') throw U.httpError(400, '文件夹名称无效');
  const newParentId = parentProvided ? normParent(req.body.parent_id) : (folder.parent_id || ROOT_ID);

  const newParent = requireFolder(newParentId);
  if (newParentId === id || isSelfOrDescendant(newParentId, id)) {
    throw U.httpError(400, '不能把文件夹移动到自身或其子目录');
  }
  if (folderNameExists(newParentId, newName, id)) throw U.httpError(400, '同级已存在同名文件夹');

  const newPhysicalPath = childPath(newParent, newName);
  const oldFull = U.resolveDrivePath(folder.physical_path);
  const newFull = U.resolveDrivePath(newPhysicalPath);
  if (oldFull !== newFull && fs.existsSync(newFull)) throw U.httpError(400, '目标路径已存在');

  const changedPath = oldFull !== newFull;
  if (changedPath && fs.existsSync(oldFull)) fs.renameSync(oldFull, newFull);

  try {
    const tx = db.transaction(() => {
      db.prepare('UPDATE drive_folders SET name = ?, parent_id = ?, physical_path = ? WHERE id = ?')
        .run(newName, newParentId, newPhysicalPath, id);
      if (changedPath) {
        const descendants = db.prepare("SELECT id, physical_path FROM drive_folders WHERE physical_path LIKE ? ESCAPE '\\'").all(
          folder.physical_path.replace(/[\\%_]/g, '\\$&') + '/%'
        );
        const upd = db.prepare('UPDATE drive_folders SET physical_path = ? WHERE id = ?');
        descendants.forEach((d) => {
          upd.run(newPhysicalPath + d.physical_path.slice(folder.physical_path.length), d.id);
        });
      }
    });
    tx();
  } catch (err) {
    if (changedPath && fs.existsSync(newFull)) {
      try { fs.renameSync(newFull, oldFull); } catch (e) {}
    }
    throw err;
  }

  res.json({ message: '已更新', id, name: newName, parent_id: newParentId, physical_path: newPhysicalPath });
}

router.put('/folders/:id', requireAdmin, handle(updateFolder));
router.patch('/folders/:id', requireAdmin, handle(updateFolder)); // 兼容旧调用

router.delete('/folders/:id', requireAdmin, handle((req, res) => {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件夹 id');
  if (id === ROOT_ID) throw U.httpError(400, '不能删除根目录');
  const folder = requireFolder(id);
  const fullPath = U.resolveDrivePath(folder.physical_path);
  if (fs.existsSync(fullPath)) fs.rmSync(fullPath, { recursive: true, force: true });
  db.prepare('DELETE FROM drive_folders WHERE id = ?').run(id);
  res.json({ message: '已删除' });
}));

// ═══════════════════════════════════════════
// 文件：读取
// ═══════════════════════════════════════════

router.get('/files', requireAuth, handle((req, res) => {
  const folderId = toId(req.query.folder_id);
  if (!folderId) throw U.httpError(400, '缺少 folder_id');
  requireFolder(folderId);
  const rows = db.prepare(
    'SELECT id, folder_id, original_name, stored_name, file_size, uploaded_at, download_count, estimated_seconds, mime FROM drive_files WHERE folder_id = ? ORDER BY uploaded_at DESC, id DESC'
  ).all(folderId);
  res.json(rows.map(serializeFile));
}));

function filePathOf(file) {
  const folder = db.prepare('SELECT physical_path FROM drive_folders WHERE id = ?').get(file.folder_id);
  if (!folder) throw U.httpError(404, '文件夹不存在');
  const dir = U.resolveDrivePath(folder.physical_path);
  const full = path.resolve(dir, file.stored_name);
  if (full !== dir && !full.startsWith(dir + path.sep)) throw U.httpError(400, '非法路径');
  return full;
}

function contentDisposition(type, name) {
  const safe = String(name || 'file').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return type + '; filename="' + safe + '"; filename*=UTF-8\'\'' + encodeURIComponent(name || 'file');
}

router.get('/files/:id/download', requireAuth, handle((req, res) => {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件 id');
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) throw U.httpError(404, '文件不存在');
  const fullPath = filePathOf(file);
  if (!fs.existsSync(fullPath)) throw U.httpError(404, '文件已丢失');

  // 断点续传请求不重复计数，只统计完整下载
  if (!req.headers.range) {
    db.prepare('UPDATE drive_files SET download_count = download_count + 1 WHERE id = ?').run(id);
  }

  res.setHeader('Content-Type', U.mimeOf(file));
  res.setHeader('Content-Disposition', contentDisposition('attachment', file.original_name));
  res.setHeader('Accept-Ranges', 'bytes');
  res.sendFile(fullPath, (err) => {
    if (err && !res.headersSent) res.status(err.statusCode || 500).json({ error: '下载失败' });
  });
}));

router.get('/files/:id/preview', requireAuth, handle((req, res) => {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件 id');
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) throw U.httpError(404, '文件不存在');
  const fullPath = filePathOf(file);
  if (!fs.existsSync(fullPath)) throw U.httpError(404, '文件已丢失');

  const mime = U.mimeOf(file);
  const rawMime = String(mime).split(';')[0].trim().toLowerCase();
  // HTML/SVG/XML 直接 inline 预览 = 同源存储型 XSS，一律降级为纯文本
  const DANGEROUS = new Set(['text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml']);
  const isDangerous = DANGEROUS.has(rawMime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  res.setHeader('Content-Disposition', contentDisposition('inline', file.original_name));

  if (isDangerous) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(fs.readFileSync(fullPath));
    return;
  }

  if (U.isTextMime(mime, file.original_name)) {
    const stat = fs.statSync(fullPath);
    const max = 2 * 1024 * 1024;
    if (stat.size > max) {
      throw U.httpError(413, '文本过大，请下载查看');
    }
    res.setHeader('Content-Type', mime.startsWith('text/') || mime.includes('charset') ? mime : mime + '; charset=utf-8');
    res.send(fs.readFileSync(fullPath));
    return;
  }

  if ((rawMime.startsWith('image/') || rawMime === 'application/pdf') && !isDangerous) {
    res.setHeader('Content-Type', mime);
    res.sendFile(fullPath, (err) => {
      if (err && !res.headersSent) res.status(err.statusCode || 500).json({ error: '预览失败' });
    });
    return;
  }

  throw U.httpError(415, '该文件类型不支持预览，请下载查看');
}));

router.get('/search', requireAuth, handle((req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ query: q, files: [], folders: [], results: [] });
  const escaped = q.replace(/[\\%_]/g, '\\$&');
  const like = "%" + escaped + "%";
  const files = db.prepare(
    "SELECT id, folder_id, original_name, stored_name, file_size, uploaded_at, download_count, estimated_seconds, mime FROM drive_files WHERE original_name LIKE ? ESCAPE '\\' ORDER BY uploaded_at DESC LIMIT 100"
  ).all(like).map(serializeFile);
  const stats = folderStats();
  const folders = db.prepare(
    "SELECT id, parent_id, name, physical_path, sort_order, created_at FROM drive_folders WHERE name LIKE ? ESCAPE '\\' AND id <> 1 ORDER BY name LIMIT 100"
  ).all(like).map((r) => serializeFolder(r, stats));
  const results = files.map((f) => Object.assign({ type: 'file' }, f))
    .concat(folders.map((f) => Object.assign({ type: 'folder' }, f)));
  res.json({ query: q, files, folders, results });
}));

// ═══════════════════════════════════════════
// 文件：上传 / 修改 / 删除
// ═══════════════════════════════════════════

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, U.TMP_DIR),
  filename: (req, file, cb) => cb(null, U.storedNameFor(file.originalname)),
});
const upload = multer({ storage, limits: { fileSize: MAX_FILE_SIZE } });

/** 上传前按 Content-Length 快速拒绝明显超配额的请求 */
function quotaPreflight(req, res, next) {
  const usage = U.getUsage(db);
  const remaining = Math.max(0, usage.quota - usage.used);
  const len = parseInt(req.headers['content-length'], 10);
  if (Number.isFinite(len) && len > remaining + 1024 * 1024) {
    return res.status(413).json({ error: '网盘容量不足', used: usage.used, quota: usage.quota });
  }
  next();
}

router.post('/files', requireAdmin, quotaPreflight, upload.single('file'), handle((req, res) => {
  if (!req.file) throw U.httpError(400, '请选择文件');
  const tmpPath = req.file.path;
  const cleanup = () => { try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) {} };

  try {
    const folderId = toId(req.body.folder_id);
    if (!folderId) throw U.httpError(400, '缺少 folder_id');
    const folder = requireFolder(folderId);

    const usage = U.getUsage(db);
    if (usage.used + req.file.size > usage.quota) {
      throw U.httpError(413, '网盘容量不足（配额 ' + Math.round(usage.quota / 1024 / 1024 / 1024) + 'GB）');
    }

    const targetDir = U.resolveDrivePath(folder.physical_path);
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    const destPath = path.join(targetDir, req.file.filename);
    try {
      fs.renameSync(tmpPath, destPath);
    } catch (err) {
      fs.copyFileSync(tmpPath, destPath);
      fs.unlinkSync(tmpPath);
    }

    const originalName = U.decodeFilename(req.file.originalname);
    const mime = req.file.mimetype || U.mimeOf(null, originalName);
    const estimatedSeconds = U.estimateSeconds(req.file.size);
    const result = db.prepare(
      'INSERT INTO drive_files (folder_id, original_name, stored_name, file_size, estimated_seconds, mime) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(folderId, originalName, req.file.filename, req.file.size, estimatedSeconds, mime);

    res.json({
      id: result.lastInsertRowid,
      folder_id: folderId,
      original_name: originalName,
      file_size: req.file.size,
      estimated_seconds: estimatedSeconds,
      mime,
      message: '上传成功',
    });
  } catch (err) {
    cleanup();
    throw err;
  }
}));

router.put('/files/:id', requireAdmin, handle((req, res) => {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件 id');
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) throw U.httpError(404, '文件不存在');

  const nameProvided = req.body && req.body.original_name !== undefined;
  const folderProvided = req.body && req.body.folder_id !== undefined;
  let newName = nameProvided ? U.decodeFilename(String(req.body.original_name)).trim() : file.original_name;
  newName = newName.replace(/[\/\\\x00-\x1f]/g, '_').replace(/\.{2,}/g, '_');
  if (!newName) throw U.httpError(400, '文件名无效');
  const newFolderId = folderProvided ? toId(req.body.folder_id) : file.folder_id;
  if (!newFolderId) throw U.httpError(400, '非法的 folder_id');
  const targetFolder = requireFolder(newFolderId);

  if (fileNameExists(newFolderId, newName, id)) throw U.httpError(400, '目标文件夹已存在同名文件');

  const oldFolder = requireFolder(file.folder_id);
  const oldDir = U.resolveDrivePath(oldFolder.physical_path);
  const newDir = U.resolveDrivePath(targetFolder.physical_path);
  const oldPath = path.join(oldDir, file.stored_name);
  const newPath = path.join(newDir, file.stored_name);

  if (oldPath !== newPath) {
    if (fs.existsSync(newPath)) throw U.httpError(400, '目标路径已存在');
    if (!fs.existsSync(newDir)) fs.mkdirSync(newDir, { recursive: true });
    if (fs.existsSync(oldPath)) {
      try {
        fs.renameSync(oldPath, newPath);
      } catch (err) {
        throw U.httpError(500, '移动文件失败');
      }
    }
  }

  try {
    db.prepare('UPDATE drive_files SET original_name = ?, folder_id = ? WHERE id = ?').run(newName, newFolderId, id);
  } catch (err) {
    if (oldPath !== newPath && fs.existsSync(newPath)) {
      try { fs.renameSync(newPath, oldPath); } catch (e) {}
    }
    throw err;
  }

  res.json({ message: '已更新', id, original_name: newName, folder_id: newFolderId });
}));

router.delete('/files/:id', requireAdmin, handle((req, res) => {
  const id = toId(req.params.id);
  if (!id) throw U.httpError(400, '非法文件 id');
  const file = db.prepare('SELECT * FROM drive_files WHERE id = ?').get(id);
  if (!file) throw U.httpError(404, '文件不存在');
  const fullPath = filePathOf(file);
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  db.prepare('DELETE FROM drive_files WHERE id = ?').run(id);
  res.json({ message: '已删除' });
}));

// multer 错误（超单文件上限等）
router.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: '单文件不能超过 1GB' });
  }
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message });
  }
  next(err);
});

module.exports = router;
