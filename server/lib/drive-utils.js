const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const BASE_DIR = path.join(__dirname, '../../uploads/drive');
const TMP_DIR = path.join(BASE_DIR, '.tmp');
const DEFAULT_QUOTA = 8 * 1024 * 1024 * 1024; // 8GB

const TEXT_EXT = new Set([
  '.txt', '.md', '.markdown', '.json', '.js', '.mjs', '.cjs', '.ts', '.tsx',
  '.css', '.html', '.htm', '.xml', '.yml', '.yaml', '.csv', '.log', '.ini',
  '.conf', '.sh', '.bash', '.py', '.c', '.h', '.cpp', '.hpp', '.java', '.go',
  '.rs', '.sql', '.svg', '.toml', '.env', '.gitignore', '.lock',
]);

const EXT_MIME = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.zip': 'application/zip',
};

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
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
}
ensureBaseDir();

/** 把用户输入变成安全的单层目录名 */
function sanitizeSegment(name) {
  let s = String(name == null ? '' : name)
    .replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.{2,}/g, '_')
    .trim();
  s = s.replace(/^\.+/, '_');
  return s;
}

/** 物理相对路径合法性：不允许 ..、绝对路径、空字节 */
function isSafeRelPath(rel) {
  if (!rel || rel === '.') return true;
  if (rel.includes('\0')) return false;
  if (path.isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]+/);
  return !parts.some((p) => p === '..');
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** 相对路径 -> 绝对路径，并保证不逃出 BASE_DIR */
function resolveDrivePath(rel) {
  if (!isSafeRelPath(rel)) throw httpError(400, '非法路径');
  const full = path.resolve(BASE_DIR, rel === '.' || !rel ? '' : rel);
  if (full !== BASE_DIR && !full.startsWith(BASE_DIR + path.sep)) {
    throw httpError(400, '非法路径');
  }
  return full;
}

function getQuota() {
  const n = parseInt(process.env.DRIVE_QUOTA_BYTES, 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_QUOTA;
}

function getUsage(db) {
  const agg = db.prepare(
    'SELECT COALESCE(SUM(file_size), 0) AS used, COUNT(*) AS files FROM drive_files'
  ).get();
  const folders = db.prepare('SELECT COUNT(*) AS c FROM drive_folders WHERE id <> 1').get().c;
  const quota = getQuota();
  const used = Number(agg.used) || 0;
  return {
    used,
    quota,
    files: Number(agg.files) || 0,
    folders: Number(folders) || 0,
    percent: quota > 0 ? Math.round((used / quota) * 1000) / 10 : 0,
  };
}

function mimeOf(file, fallbackName) {
  if (file && file.mime) return file.mime;
  const name = (file && file.original_name) || fallbackName || '';
  const ext = path.extname(String(name)).toLowerCase();
  return EXT_MIME[ext] || 'application/octet-stream';
}

function isTextMime(mime, name) {
  if (mime && (mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml' || mime === 'image/svg+xml')) return true;
  const ext = path.extname(String(name || '')).toLowerCase();
  return TEXT_EXT.has(ext);
}

function storedNameFor(originalName) {
  const ext = path.extname(decodeFilename(originalName) || '').toLowerCase();
  const safeExt = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '';
  const rand = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : (Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex'));
  return rand + safeExt;
}

function estimateSeconds(bytes) {
  return Math.max(1, Math.ceil((bytes || 0) / (2 * 1024 * 1024))); // 约 2MB/s
}

/** 启动时幂等迁移：drive_files 增加 mime 列 */
function initSchema(db) {
  const cols = db.prepare('PRAGMA table_info(drive_files)').all();
  if (!cols.some((c) => c.name === 'mime')) {
    db.exec('ALTER TABLE drive_files ADD COLUMN mime TEXT');
  }
}

module.exports = {
  BASE_DIR,
  TMP_DIR,
  DEFAULT_QUOTA,
  decodeFilename,
  sanitizeSegment,
  isSafeRelPath,
  resolveDrivePath,
  getQuota,
  getUsage,
  mimeOf,
  isTextMime,
  storedNameFor,
  estimateSeconds,
  initSchema,
  httpError,
};
