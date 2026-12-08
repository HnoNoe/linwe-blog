# Faustus部落格 · 博客 2.0

个人站点：**https://linwe.top** —— 文字 / 音乐 / 网盘 / 工具四合一，纸面（早期互联网）视觉风格。

仓库：https://github.com/HnoNoe/linwe-blog

---

## 1. 项目简介

| 模块 | 说明 |
| --- | --- |
| 博客首页 | 公告、日记、精选文字，纸面卡片式排版 |
| 精选音乐 | 文件夹化管理，上传后自动读 ID3 标签，网页内播放 |
| 我的网盘 | 树形目录、搜索、重命名/移动、图片/PDF/文本预览、Range 断点下载 |
| 我的工具 | 外链工具集合，管理员可增删 |
| 放映室 | 外链到 `https://191.40.37.22.sslip.io/video/`（新窗口） |
| 管理后台 | 管理员：内容与文件 CRUD、邀请码；朋友：只读 + 下载 |

技术栈：Node.js 20 + Express 4 + SQLite（better-sqlite3）+ express-session + multer + music-metadata + nodemailer，前端为原生 HTML/CSS/JS 单页（`public/index.html`）。进程由 PM2 托管（进程名 `blog`，监听 `127.0.0.1:3000`），Nginx 反代到 https。

## 2. 目录结构

```
blog/
├── server/
│   ├── index.js            # 入口：加载 .env、注册路由、监听 3000
│   ├── db.js               # SQLite 连接与建表/迁移
│   ├── email.js            # SMTP 发信（注册验证码）
│   ├── middleware.js       # 登录态 / 角色校验
│   └── routes/
│       ├── auth.js         # 登录、注册、邀请码
│       ├── home.js         # 公告 + 日记
│       ├── music.js        # 音乐与文件夹
│       ├── pdfs.js         # PDF 文档
│       ├── drive.js        # 网盘（2.0：树、配额、预览、Range）
│       ├── tools.js        # 工具外链
│       ├── cv.js           # 简历
│       ├── admin.js        # 管理接口
│       └── deploy.js       # GitHub Webhook 接收端（/api/deploy）
├── public/
│   ├── index.html          # 单页前端（含 theme.css 覆盖层）
│   └── cv-editor.html      # 简历编辑器
├── deploy/
│   ├── run.sh              # 自动部署脚本（pull → npm ci → pm2 restart）
│   └── last-deploy.log     # 部署日志（git 忽略，自动追加）
├── docs/
│   ├── blog2-design.md     # 2.0 设计总纲
│   └── webhook-setup.md    # GitHub Webhook 注册与验签说明
├── scripts/
│   └── register-webhook.sh # 用 API 注册/更新 webhook
├── data/                   # SQLite 数据文件（git 忽略）
├── uploads/                # 音乐、PDF、网盘文件（git 忽略）
├── deploy.sh               # 服务器首次部署入口
├── .env / .env.example     # 环境变量（.env 不进 git）
└── package.json
```

## 3. 本地开发

要求：Node.js >= 18（推荐 20 LTS）、npm >= 9。

```bash
git clone git@github.com:HnoNoe/linwe-blog.git
cd linwe-blog

npm ci                      # 含 devDependencies（nodemon）
cp .env.example .env        # 至少补 SESSION_SECRET、SITE_URL
npm run dev                 # nodemon 热重载，http://localhost:3000
```

首次启动会自动建表并在 `data/` 生成 SQLite 文件；`uploads/` 下按模块自动创建子目录。

## 4. 环境变量

| 键 | 必填 | 说明 |
| --- | --- | --- |
| `PORT` | 否 | 默认 3000，仅监听本机，由 Nginx 反代 |
| `NODE_ENV` | 否 | 生产填 `production` |
| `SESSION_SECRET` | 是 | 会话签名密钥，随机长字符串 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | 是 | 发信服务器（QQ 邮箱用授权码） |
| `SMTP_USER` / `SMTP_PASS` | 是 | 发信账号与授权码 |
| `SITE_URL` | 是 | 邮件里链接的站点地址，如 `https://linwe.top` |
| `CV_DIR` | 否 | 简历文件目录 |
| `CV_GATE_PASSWORD` | 否 | 简历页访问口令 |
| `DRIVE_QUOTA_BYTES` | 否 | 网盘配额，默认 `8589934592`（8GB） |
| `DEPLOY_SECRET` | 是（自动部署） | GitHub Webhook 验签密钥，64 位 hex，见第 6 节 |

`.env` 已加入 `.gitignore`，只提交 `.env.example` 占位。

## 5. 部署

### 5.1 服务器首次部署（只做一次）

```bash
cd /root/blog
bash deploy.sh --check     # 先体检：Node >= 18、pm2 是否就绪
bash deploy.sh             # 建目录、npm ci、pm2 启动 blog、pm2 save
```

Nginx 反代与 HTTPS 证书属于一次性基础设施，不在此脚本内；配置见 `nginx.conf`。

### 5.2 日常部署

```bash
bash /root/blog/deploy/run.sh
```

脚本行为（幂等，可重复执行）：

1. `flock` 加锁，避免 Webhook 连发导致并发 pull；
2. `git pull --ff-only origin main` —— 有冲突时**失败退出**，不强拉、不重启；
3. 比较 `package-lock.json` 的 sha256，有变化才 `npm ci --omit=dev`；
4. `pm2 restart blog`（无该进程则 `pm2 start`），`pm2 save`；
5. 轮询 `http://127.0.0.1:3000/` 最多 15 秒做健康检查；
6. 全过程追加到 `deploy/last-deploy.log`（每行带时间戳，超过 5MB 自动截断保留最近 2000 行）。

### 5.3 自动部署（Webhook）

```
git push origin main
      │
      ▼
GitHub Webhook（push 事件，JSON）
      │  POST https://linwe.top/api/deploy
      │  X-Hub-Signature-256: sha256=HMAC(DEPLOY_SECRET, raw body)
      ▼
server/routes/deploy.js  —— 验签失败 401；通过则后台执行 deploy/run.sh，立即 200
      │
      ▼
deploy/run.sh：pull → 按需 npm ci → pm2 restart → 写日志
```

- 注册/更新：`bash scripts/register-webhook.sh`（或见 `docs/webhook-setup.md` 手工步骤）。
- 密钥：`.env` 中的 `DEPLOY_SECRET` 必须与 GitHub 后台填写的 Secret 完全一致；改密钥后要 `pm2 restart blog` 才生效。
- 查看结果：`tail -f /root/blog/deploy/last-deploy.log`；GitHub 仓库 Settings → Webhooks → Recent Deliveries 可看请求与重投。

手动模拟一次部署（便于调试）：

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

## 6. 网盘配额与限制

| 项 | 值 | 说明 |
| --- | --- | --- |
| 总配额 | 8 GiB（`DRIVE_QUOTA_BYTES=8589934592`） | 上传前校验，超限返回 413 |
| 单文件上限 | 1 GiB | 前端提示 + 服务端拒绝 |
| 上传限速估算 | 2 MB/s | 用于前端展示预计剩余秒数 |
| Nginx `client_max_body_size` | 1024M | 否则 1GB 文件会被 Nginx 先拦下 |
| 下载 | 支持 HTTP Range | 断点续传、拖动进度条 |

权限模型：登录用户可浏览/下载/预览；仅管理员可上传、新建文件夹、重命名、移动、删除（根目录 `id=1` 禁止删除）。

## 7. 常用命令

```bash
# 进程
pm2 status blog
pm2 logs blog --lines 100
pm2 restart blog

# 部署
bash deploy/run.sh                  # 手动部署
npm run deploy                      # 同上
bash deploy.sh --check              # 首次部署体检
tail -f deploy/last-deploy.log      # 部署日志

# 站点自检
curl -s -o /dev/null -w '%{http_code}\n' https://linwe.top/
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/

# Git（部署密钥已配，core.sshCommand 指向 /root/.ssh/linwe_blog_deploy）
git -C /root/blog status
git -C /root/blog log --oneline -5
```

## 8. 排错速查

| 现象 | 排查 |
| --- | --- |
| 首页 502 | `pm2 status blog`；`pm2 logs blog` 看启动报错（多为 .env 缺失或端口占用） |
| Webhook 返回 401 | `.env` 的 `DEPLOY_SECRET` 与 GitHub Secret 不一致，或服务未重启加载新值 |
| Webhook 返回 404 | `server/routes/deploy.js` 未注册到 `server/index.js` |
| push 后没上线 | 看 Recent Deliveries 响应码 + `deploy/last-deploy.log` |
| 部署失败但站点正常 | 多为 `git pull` 冲突（服务器有本地改动），`git status` 处理后重跑 |
| 上传 413 | 文件超单文件上限或配额；确认 Nginx `client_max_body_size 1024M` |
