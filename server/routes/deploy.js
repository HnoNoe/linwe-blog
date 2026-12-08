const express = require('express');
const crypto = require('crypto');
const { spawn } = require('child_process');

const router = express.Router();
const DEPLOY_SCRIPT = '/root/blog/deploy/run.sh';

function timingSafeEqualHex(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * GitHub Webhook 入口。
 * 必须使用原始 body 计算 HMAC-SHA256，因此本路由在 express.json() 之前挂载，
 * 并在路由内部使用 express.raw()。
 */
router.post('/', express.raw({ type: '*/*', limit: '25mb' }), (req, res) => {
  const secret = process.env.DEPLOY_SECRET;
  const signature = req.get('X-Hub-Signature-256') || '';

  if (!secret || !signature.startsWith('sha256=')) {
    return res.status(401).json({ error: 'invalid signature' });
  }

  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

  if (!timingSafeEqualHex(signature, expected)) {
    return res.status(401).json({ error: 'invalid signature' });
  }

  // 只处理 push 事件；GitHub 首次配置的 ping 直接 200 忽略，避免误触发部署
  const event = req.get("X-GitHub-Event") || "";
  if (event && event !== "push") {
    return res.status(200).json({ message: "ignored event", event });
  }

  // 先返回 200，部署脚本后台执行（命令写死，不拼接任何用户输入）
  res.status(200).json({ message: 'deploy triggered' });

  try {
    const child = spawn('bash', [DEPLOY_SCRIPT], {
      cwd: '/root/blog',
      detached: true,
      stdio: 'ignore',
      env: process.env,
    });
    child.on('error', (err) => console.error('[deploy] spawn error:', err.message));
    child.unref();
    console.log('[deploy] webhook verified, run.sh triggered');
  } catch (err) {
    console.error('[deploy] trigger error:', err.message);
  }
});

module.exports = router;
