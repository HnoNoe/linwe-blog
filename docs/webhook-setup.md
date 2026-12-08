# GitHub Webhook 自动部署配置

目标链路：`git push origin main` → GitHub Webhook → `POST https://linwe.top/api/deploy` → 验签通过后执行 `/root/blog/deploy/run.sh` → 站点更新。

---

## 1. 生成并写入 DEPLOY_SECRET

```bash
cd /root/blog
openssl rand -hex 32          # 32 字节 → 64 位 hex，复制输出
```

把结果追加进 `.env`（不要覆盖已有键）：

```bash
echo "DEPLOY_SECRET=<上面生成的64位hex>" >> /root/blog/.env
pm2 restart blog              # 服务启动时读 .env，改完必须重启
```

`.env` 不进 git；仓库里只有 `.env.example` 的占位说明。

> 密钥要求：只含 `[0-9a-f]`，长度 64。GitHub 端 Secret 必须与此**完全一致**，多一个空格都会 401。

## 2. 注册 Webhook

### 方式 A：脚本（推荐，幂等）

```bash
cd /root/blog
GITHUB_TOKEN=ghp_xxx bash scripts/register-webhook.sh
# 或：bash scripts/register-webhook.sh --token ghp_xxx --url https://linwe.top/api/deploy
```

脚本会先列出现有 hooks，若已有相同 URL 则 `PATCH` 更新，否则 `POST` 新建，最后打印 hook id 与 URL。secret 默认从 `.env` 的 `DEPLOY_SECRET` 读取。

### 方式 B：GitHub 网页

1. 打开 https://github.com/HnoNoe/linwe-blog/settings/hooks
2. **Add webhook**
3. 填写：

| 字段 | 值 |
| --- | --- |
| Payload URL | `https://linwe.top/api/deploy` |
| Content type | `application/json` |
| Secret | `.env` 里的 `DEPLOY_SECRET` |
| SSL verification | Enable SSL verification |
| Which events | **Just the push event** |
| Active | ✅ |

4. Add webhook。GitHub 会立刻发一次 `ping`，`/api/deploy` 应返回 2xx（实现里对 `X-GitHub-Event: ping` 直接 200）。

### 方式 C：curl 直接调 API

```bash
TOKEN=ghp_xxx
SECRET=$(grep '^DEPLOY_SECRET=' /root/blog/.env | cut -d= -f2)

curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  https://api.github.com/repos/HnoNoe/linwe-blog/hooks \
  -d "{\"name\":\"web\",\"active\":true,\"events\":[\"push\"],\"config\":{\"url\":\"https://linwe.top/api/deploy\",\"content_type\":\"json\",\"secret\":\"$SECRET\",\"insecure_ssl\":\"0\"}}"
```

注册后确认：

```bash
curl -sS -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/repos/HnoNoe/linwe-blog/hooks \
  | python3 -c 'import sys,json; [print(h["id"], h["config"]["url"], h["events"], h["active"]) for h in json.load(sys.stdin)]'
```

## 3. 验签原理（实现要点）

GitHub 用 `DEPLOY_SECRET` 对**原始请求体字节**做 HMAC-SHA256，放在请求头：

```
X-Hub-Signature-256: sha256=<hex digest>
```

服务端必须：

1. **拿原始 body**，不能用 JSON 解析后的对象重新序列化（空格/键序会变，签名必错）；
2. 用同一 secret 计算 HMAC-SHA256；
3. 用**恒定时间比较**（`crypto.timingSafeEqual`）避免时序侧信道；
4. 不合法直接 `401`，不执行任何命令。

Express 参考实现：

```js
const crypto = require('crypto');

// 关键：保留原始字节
app.use(express.json({
  verify: (req, _res, buf) => { req.rawBody = buf; }
}));

function verifyGithubSignature(req) {
  const secret = process.env.DEPLOY_SECRET;
  const header = req.get('X-Hub-Signature-256') || '';
  if (!secret || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(req.rawBody || Buffer.alloc(0))
    .digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

router.post('/api/deploy', (req, res) => {
  if (req.get('X-GitHub-Event') === 'ping') return res.json({ ok: true, pong: true });
  if (!verifyGithubSignature(req)) return res.status(401).json({ error: 'invalid signature' });
  // 后台执行，立即 200，避免 GitHub 10s 超时
  require('child_process').spawn('bash', ['/root/blog/deploy/run.sh'], {
    detached: true, stdio: 'ignore', cwd: '/root/blog',
  }).unref();
  res.json({ ok: true, queued: true });
});
```

安全约束：脚本路径写死，不拼接任何请求字段；只接受 `push` 事件。

## 4. 验证

### 4.1 模拟合法请求

```bash
SECRET=$(grep '^DEPLOY_SECRET=' /root/blog/.env | cut -d= -f2)
BODY='{"ref":"refs/heads/main"}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')

curl -i -X POST https://linwe.top/api/deploy \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: push' \
  -H "X-Hub-Signature-256: sha256=$SIG" \
  -d "$BODY"
```

期望 `200`，随后 `tail -f /root/blog/deploy/last-deploy.log` 能看到 `=== deploy start ===`。

### 4.2 验证拒绝非法签名

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://linwe.top/api/deploy \
  -H 'Content-Type: application/json' \
  -H 'X-GitHub-Event: push' \
  -H 'X-Hub-Signature-256: sha256=deadbeef' \
  -d '{"ref":"refs/heads/main"}'
```

期望 `401`。

### 4.3 真实 push

```bash
git commit --allow-empty -m "test: webhook"
git push origin main
```

到 GitHub Settings → Webhooks → 该 hook → **Recent Deliveries** 查看：响应码 200、耗时、请求体；失败可点 **Redeliver** 重投。

## 5. 排错

| 现象 | 原因 / 处理 |
| --- | --- |
| 404 | `server/routes/deploy.js` 未挂载到 `server/index.js`，或 Nginx 未转发 `/api/` |
| 401 | Secret 不一致；或 `NODE_ENV` 下没重启进程，旧值仍在内存；或用了 JSON 重序列化后的 body 算签名 |
| 200 但站点没更新 | 看 `last-deploy.log`：pull 冲突 / npm ci 失败 / pm2 restart 失败 |
| 部署反复触发 | 检查是否有其他 hook 或 CI 也在 push 同一分支（脚本幂等，`flock` 会串行化） |
| 超时（GitHub 10s） | 路由必须**先返回 200 再后台跑脚本**，不能同步等待 |
| 修改 Secret 后全 401 | 改 `.env` → `pm2 restart blog` → 同时在 GitHub 后台更新 Secret |

## 6. 相关文件

- `/root/blog/server/routes/deploy.js` —— 接收端（验签 + 触发）
- `/root/blog/deploy/run.sh` —— 实际部署动作
- `/root/blog/deploy/last-deploy.log` —— 部署日志（已 gitignore）
- `/root/blog/scripts/register-webhook.sh` —— 注册脚本
