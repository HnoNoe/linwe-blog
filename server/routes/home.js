const express = require('express');
const https = require('https');
const { getDb } = require('../db');
const { requireAdmin, requireAuth } = require('../middleware');

const router = express.Router();

// 天气：先试 wttr.in，失败则用 Open-Meteo（国内通常可访问、免 key）
function tryWttrIn(lat, lon, onSuccess, onFail) {
  const useCoords = Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  const path = useCoords ? `/@${lat},${lon}?format=j1` : '/?format=j1';
  const opts = {
    hostname: 'wttr.in',
    path,
    method: 'GET',
    headers: { 'Accept': 'application/json', 'User-Agent': 'BlogWeatherProxy/1.0' },
  };
  const proxy = https.request(opts, (proxyRes) => {
    if (proxyRes.statusCode !== 200) { onFail(); return; }
    let raw = '';
    proxyRes.setEncoding('utf8');
    proxyRes.on('data', (chunk) => { raw += chunk; });
    proxyRes.on('end', () => {
      try {
        const data = JSON.parse(raw);
        if (data.current_condition && data.current_condition[0]) {
          onSuccess(data);
          return;
        }
      } catch (_) {}
      onFail();
    });
  });
  proxy.on('error', () => onFail());
  proxy.setTimeout(6000, () => { proxy.destroy(); onFail(); });
  proxy.end();
}

// Open-Meteo 转成前端期望的 wttr 格式；weathercode 为 WMO 码
function openMeteoToWttr(om) {
  const c = om.current_weather || {};
  const code = c.weathercode != null ? c.weathercode : 0;
  const temp = c.temperature != null ? Math.round(c.temperature) : 0;
  return {
    current_condition: [{
      temp_C: String(temp),
      weatherCode: String(code),
      weatherDesc: [{ value: c.weathercode ? '' : '—' }],
      lang_zh: [{ value: '' }],
    }],
  };
}

function tryOpenMeteo(lat, lon, onSuccess, onFail) {
  const latitude = Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : 39.9;
  const longitude = Number.isFinite(lon) && lon >= -180 && lon <= 180 ? lon : 116.4;
  const path = `/v1/forecast?latitude=${latitude}&longitude=${longitude}&current_weather=true`;
  const opts = {
    hostname: 'api.open-meteo.com',
    path,
    method: 'GET',
    headers: { 'Accept': 'application/json' },
  };
  const req = https.request(opts, (proxyRes) => {
    if (proxyRes.statusCode !== 200) { onFail(); return; }
    let raw = '';
    proxyRes.setEncoding('utf8');
    proxyRes.on('data', (chunk) => { raw += chunk; });
    proxyRes.on('end', () => {
      try {
        const data = JSON.parse(raw);
        if (data.current_weather) {
          onSuccess(openMeteoToWttr(data));
          return;
        }
      } catch (_) {}
      onFail();
    });
  });
  req.on('error', () => onFail());
  req.setTimeout(8000, () => { req.destroy(); onFail(); });
  req.end();
}

router.get('/weather', (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  // 只允许结束一次：wttr 超时/连接错误可能同时触发 error 与 timeout 回调，
  // 重复 res.json 会抛 ERR_HTTP_HEADERS_SENT 并让 Node 进程退出。
  let settled = false;
  const done = (fn) => {
    if (settled) return;
    settled = true;
    try { fn(); } catch (e) { console.error('[weather] reply failed:', e && e.message); }
  };
  tryWttrIn(lat, lon,
    (data) => done(() => res.json(data)),
    () => tryOpenMeteo(lat, lon,
      (data) => done(() => res.json(data)),
      () => done(() => res.status(502).json({ error: '天气服务暂时不可用' }))));
});

// Get announcement
router.get('/announcement', (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT content, updated_at FROM announcements WHERE id = 1').get();
  res.json(row || { content: '', updated_at: null });
});

// Update announcement (admin only)
router.put('/announcement', requireAdmin, (req, res) => {
  const { content } = req.body;
  if (content === undefined) return res.status(400).json({ error: '内容不能为空' });
  const db = getDb();
  db.prepare('UPDATE announcements SET content = ?, updated_at = unixepoch() WHERE id = 1').run(content);
  res.json({ message: '公告已更新' });
});

// Get diaries list（未登录也可查看）
router.get('/diaries', (req, res) => {
  const db = getDb();
  const diaries = db.prepare('SELECT id, date, updated_at FROM diaries ORDER BY date DESC').all();
  res.json(diaries);
});

// Get single diary（未登录也可查看）
router.get('/diaries/:date', (req, res) => {
  const db = getDb();
  const diary = db.prepare('SELECT * FROM diaries WHERE date = ?').get(req.params.date);
  if (!diary) return res.status(404).json({ error: '日记不存在' });
  // Friends can only read, admin can read/write (checked in PUT)
  res.json(diary);
});

// Save/update diary (admin only)
router.put('/diaries/:date', requireAdmin, (req, res) => {
  const { content } = req.body;
  if (!content && content !== '') return res.status(400).json({ error: '内容不能为空' });
  const { date } = req.params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: '日期格式错误' });
  const db = getDb();
  db.prepare(`
    INSERT INTO diaries (date, content, updated_at) VALUES (?, ?, unixepoch())
    ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = unixepoch()
  `).run(date, content);
  res.json({ message: '日记已保存' });
});

// Delete diary (admin only)
router.delete('/diaries/:date', requireAdmin, (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM diaries WHERE date = ?').run(req.params.date);
  res.json({ message: '已删除' });
});

// 留言：所有人可看，仅注册用户可发
router.get('/guestbook', (req, res) => {
  const db = getDb();
  const list = db.prepare(
    'SELECT id, user_id, username, content, created_at FROM guestbook ORDER BY created_at DESC LIMIT 200'
  ).all();
  res.json(list);
});

router.post('/guestbook', requireAuth, (req, res) => {
  const content = (req.body && req.body.content || '').trim();
  if (!content) return res.status(400).json({ error: '留言内容不能为空' });
  const db = getDb();
  const result = db.prepare(
    'INSERT INTO guestbook (user_id, username, content) VALUES (?, ?, ?)'
  ).run(req.user.id, req.user.username, content);
  res.json({ id: result.lastInsertRowid, message: '留言成功' });
});

module.exports = router;
