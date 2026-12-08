const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { parseFile } = require('music-metadata');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');

const router = express.Router();

const MUSIC_DIR = path.join(__dirname, '../../uploads/music');
const COVERS_DIR = path.join(__dirname, '../../uploads/music/covers');

if (!fs.existsSync(COVERS_DIR)) fs.mkdirSync(COVERS_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, MUSIC_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e6);
    const ext = path.extname(file.originalname);
    cb(null, unique + ext);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowed = ['.mp3', '.flac', '.wav', '.ogg', '.m4a', '.aac'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('不支持的音频格式'));
  },
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
});

async function extractMetadata(filePath, originalName) {
  try {
    const meta = await parseFile(filePath);
    const common = meta.common;
    let coverFilename = null;

    // Extract cover art
    if (common.picture && common.picture.length > 0) {
      const pic = common.picture[0];
      const ext = pic.format.includes('png') ? '.png' : '.jpg';
      coverFilename = Date.now() + '-cover' + ext;
      fs.writeFileSync(path.join(COVERS_DIR, coverFilename), pic.data);
    }

    return {
      title: common.title || path.basename(originalName, path.extname(originalName)),
      artist: common.artist || common.albumartist || '未知艺术家',
      album: common.album || '未知专辑',
      duration: meta.format.duration || 0,
      coverFilename,
    };
  } catch (e) {
    return {
      title: path.basename(originalName, path.extname(originalName)),
      artist: '未知艺术家',
      album: '未知专辑',
      duration: 0,
      coverFilename: null,
    };
  }
}

// List folders + all music（未登录也可查看精选音乐）
router.get('/', (req, res) => {
  const db = getDb();
  const folders = db.prepare('SELECT * FROM music_folders ORDER BY sort_order ASC, id ASC').all();
  const tracks = db.prepare('SELECT * FROM music ORDER BY COALESCE(folder_id, 0), sort_order ASC, id ASC').all();
  const folderOrder = new Map(folders.map((f, i) => [f.id, i]));
  const nullOrder = folders.length;
  tracks.sort((a, b) => {
    const orderA = a.folder_id == null ? nullOrder : (folderOrder.get(a.folder_id) ?? nullOrder);
    const orderB = b.folder_id == null ? nullOrder : (folderOrder.get(b.folder_id) ?? nullOrder);
    if (orderA !== orderB) return orderA - orderB;
    return (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id;
  });
  res.json({ folders, tracks });
});

// List folders only（未登录也可查看）
router.get('/folders', (req, res) => {
  const db = getDb();
  const folders = db.prepare('SELECT * FROM music_folders ORDER BY sort_order ASC, id ASC').all();
  res.json(folders);
});

// Create folder (admin)
router.post('/folders', requireAdmin, (req, res) => {
  const name = (req.body && req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '文件夹名称不能为空' });
  const db = getDb();
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM music_folders').get();
  const result = db.prepare('INSERT INTO music_folders (name, sort_order) VALUES (?, ?)').run(name, maxOrder.next);
  res.json({ id: result.lastInsertRowid, name, sort_order: maxOrder.next, message: '已创建' });
});

// Update folder (admin)
router.patch('/folders/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const name = (req.body && req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '文件夹名称不能为空' });
  const db = getDb();
  const result = db.prepare('UPDATE music_folders SET name = ? WHERE id = ?').run(name, id);
  if (result.changes === 0) return res.status(404).json({ error: '文件夹不存在' });
  res.json({ message: '已更新' });
});

// Delete folder (admin), unassign tracks
router.delete('/folders/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const db = getDb();
  db.prepare('UPDATE music SET folder_id = NULL, sort_order = 0 WHERE folder_id = ?').run(id);
  const result = db.prepare('DELETE FROM music_folders WHERE id = ?').run(id);
  if (result.changes === 0) return res.status(404).json({ error: '文件夹不存在' });
  res.json({ message: '已删除' });
});

// Upload music (admin only)
router.post('/', requireAdmin, upload.single('music'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择音频文件' });
    const meta = await extractMetadata(req.file.path, req.file.originalname);
    const folderId = req.body && req.body.folder_id ? parseInt(req.body.folder_id, 10) || null : null;
    const db = getDb();
    const result = db.prepare(`
      INSERT INTO music (filename, original_name, title, artist, album, duration, cover_filename, file_size, folder_id, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(req.file.filename, req.file.originalname, meta.title, meta.artist, meta.album, meta.duration, meta.coverFilename, req.file.size, folderId);
    res.json({ id: result.lastInsertRowid, ...meta, folder_id: folderId, message: '上传成功' });
  } catch (err) {
    console.error('Music upload error:', err);
    res.status(500).json({ error: '上传失败' });
  }
});

// Stream music（未登录也可收听）
router.get('/:id/stream', (req, res) => {
  const db = getDb();
  const track = db.prepare('SELECT * FROM music WHERE id = ?').get(req.params.id);
  if (!track) return res.status(404).json({ error: '不存在' });
  const filePath = path.join(MUSIC_DIR, track.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件丢失' });

  const stat = fs.statSync(filePath);
  const range = req.headers.range;
  const ext = path.extname(track.filename).toLowerCase();
  const mimeMap = { '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac' };
  const contentType = mimeMap[ext] || 'audio/mpeg';

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunkSize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fileStream.pipe(res);
  } else {
    res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(res);
  }
});

// Get cover image
router.get('/:id/cover', (req, res) => {
  const db = getDb();
  const track = db.prepare('SELECT cover_filename FROM music WHERE id = ?').get(req.params.id);
  if (!track || !track.cover_filename) {
    return res.sendFile(path.join(__dirname, '../../public/default-cover.svg'));
  }
  const coverPath = path.join(COVERS_DIR, track.cover_filename);
  if (!fs.existsSync(coverPath)) {
    return res.sendFile(path.join(__dirname, '../../public/default-cover.svg'));
  }
  res.sendFile(coverPath);
});

// Update track (admin): title, artist, album, folder_id, sort_order
router.patch('/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const body = req.body || {};
  const db = getDb();
  const track = db.prepare('SELECT id FROM music WHERE id = ?').get(id);
  if (!track) return res.status(404).json({ error: '曲目不存在' });
  const updates = [];
  const values = [];
  if (typeof body.title === 'string') { updates.push('title = ?'); values.push(body.title.trim() || null); }
  if (typeof body.artist === 'string') { updates.push('artist = ?'); values.push(body.artist.trim() || null); }
  if (typeof body.album === 'string') { updates.push('album = ?'); values.push(body.album.trim() || null); }
  if (body.folder_id !== undefined) { updates.push('folder_id = ?'); values.push(body.folder_id == null || body.folder_id === '' ? null : parseInt(body.folder_id, 10)); }
  if (typeof body.sort_order === 'number' || (typeof body.sort_order === 'string' && body.sort_order !== '')) { updates.push('sort_order = ?'); values.push(parseInt(body.sort_order, 10) || 0); }
  if (updates.length === 0) return res.json({ message: '无变更' });
  values.push(id);
  db.prepare(`UPDATE music SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  res.json({ message: '已更新' });
});

// Delete music (admin only)
router.delete('/:id', requireAdmin, (req, res) => {
  const db = getDb();
  const track = db.prepare('SELECT * FROM music WHERE id = ?').get(req.params.id);
  if (!track) return res.status(404).json({ error: '不存在' });
  const filePath = path.join(MUSIC_DIR, track.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  if (track.cover_filename) {
    const coverPath = path.join(COVERS_DIR, track.cover_filename);
    if (fs.existsSync(coverPath)) fs.unlinkSync(coverPath);
  }
  db.prepare('DELETE FROM music WHERE id = ?').run(req.params.id);
  res.json({ message: '已删除' });
});

module.exports = router;
