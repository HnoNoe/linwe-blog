# 博客 2.0 设计总纲（总工程师定稿 2026-12-08）

站点：https://linwe.top （149.104.21.54，/root/blog，PM2 `blog` :3000，nginx 反代）
仓库：https://github.com/HnoNoe/linwe-blog （服务器 /root/blog 已 git 化，部署密钥已配）

## 0. 本轮目标（用户原话）

1. 博客接上 GitHub，页面可跳转「放映室」和 GitHub；
2. 博客视觉改用「视频网站」即 screenroom 早期互联网纸面风格；
3. 把「半成品文件资料存储」做成真正可用的网盘；
4. 自动部署：push 到 GitHub → 服务器自动上线。

## 1. 视觉规范（screenroom 移植）

参考：191.40.37.22:/opt/screenroom/public/style.css（993 行）。
核心 token（写成一个 :root 覆盖块，放到 index.html 现有 <style> 末尾优先）：

```
--paper:#ded7c4; --paper-2:#d3ccb8; --panel:#f5f1e4; --panel-2:#ece6d4;
--ink:#23221d; --ink-2:#4b473c; --muted:#6f6959;
--line:#8f8774; --line-2:#b7af9a; --line-dark:#5d574a;
--accent:#a8472a; --accent-2:#c25a38; --link:#1c4a9c;
--ok:#2d6a3a; --warn:#8a5a12; --err:#9c2b24;
字体：正文 Tahoma, "Microsoft YaHei", sans-serif 13px；标题 serif（Songti SC, SimSun, serif）。
```

规则：
- 圆角 0；边框 2px 立体：上/左 #fffbe9 高光，下/右 --line-dark；按钮按下边框翻转。
- 页面背景 #ded7c4 + 纸纹（repeating-linear-gradient 极淡）。
- 卡片 --panel 底 + 1px --line-2 边框，标题用 --line-dark 下划 1px。
- 链接 --link 蓝、hover --accent 红棕；分割线 --line。
- 现有夜间主题按钮改为「纸面/夜间」两态：纸面为默认。
- 深色元素（#0d0e12 等）全部映射到纸面 token；但保留 --stage:#08080a 用于音乐播放器封面区。
- 必须保留现有 JS 行为：登录、注册、日记、音乐播放/上传、工具、天气、点阵动画、版本号。改样式优先「覆盖」，不改 JS 逻辑。

## 2. 信息架构（导航）

```
Faustus部落格   [博客首页] [精选文字] [精选音乐] [我的文档] [我的网盘] [我的工具]
                [放映室↗] [GitHub↗]  (右侧) 简历 | 管理后台 | 登录/注册
```

- 放映室 https://191.40.37.22.sslip.io/video/ （target=_blank rel=noopener）
- GitHub https://github.com/HnoNoe/linwe-blog （target=_blank rel=noopener）
- 「我的文档」指向现有 pdfs 页（若前端已有 PDF 页面则挂上，无则并入首页卡片）。
- 首页新增两块「传送门」卡片：放映室、GitHub，风格同 screenroom 卡片（serif 标题 + 2px 边框 + hover 抬升）。

## 3. 网盘 2.0 需求

保留权限模型：登录用户浏览/下载；管理员上传/新建/改名/移动/删除。
新增：面包屑、搜索、容量条、文件类型图标、重命名/移动、预览（图片/pdf/文本）、下载（支持 Range）、多文件上传进度。
配额：DRIVE_QUOTA_BYTES=8589934592（8GB），上传前校验，超限 413。
单文件上限 1GB；nginx client_max_body_size 改成 1024M（改 /etc/nginx/sites-enabled/blog 并 reload）。

### API 契约（前端 B / 后端 A 共用，必须严格一致）

```
GET    /api/drive/folders                  → 扁平数组 [{id,parent_id,name,physical_path,sort_order}]（兼容旧前端）
GET    /api/drive/tree                     → 同 folders，另带 {file_count,total_size} 汇总
GET    /api/drive/usage                    → {used,quota,files,folders,percent}
GET    /api/drive/files?folder_id=N        → [{id,folder_id,original_name,file_size,uploaded_at,download_count,estimated_seconds,mime}]
POST   /api/drive/folders {parent_id,name} → {id}（admin）
PUT    /api/drive/folders/:id {name?,parent_id?} → {message}（admin，改名同步物理目录，移动校验重名/环）
DELETE /api/drive/folders/:id              → {message}（admin，递归删物理目录，禁删 id=1）
POST   /api/drive/files (multipart: file, folder_id) → 文件记录（admin）
PUT    /api/drive/files/:id {original_name?,folder_id?} → {message}（admin）
DELETE /api/drive/files/:id                → {message}（admin，删物理文件）
GET    /api/drive/files/:id/download       → 文件流，支持 Range（需登录）
GET    /api/drive/files/:id/preview        → inline，图片/pdf/text（需登录）
GET    /api/drive/search?q=key             → 文件+文件夹匹配
```

注意：drive_files 表需加 mime 列（ALTER TABLE，启动时幂等检测）。上传大小限制 1GB；估算秒数保持 2MB/s。

## 4. 部署钩子（GitHub Webhook → 服务器）

```
POST /api/deploy
Header: X-Hub-Signature-256: sha256=<hmac(secret, raw body)>
行为：校验 HMAC（DEPLOY_SECRET，.env）→ 后台执行 deploy/run.sh → 200
```

deploy/run.sh：`git -C /root/blog pull --ff-only` → 若 package-lock 变化 `npm ci --omit=dev` → `pm2 restart blog` → 写 deploy/last-deploy.log。
Webhook 注册：repo push 事件，content_type=json，URL https://linwe.top/api/deploy，secret 与 .env DEPLOY_SECRET 一致。
安全：仅接受 HMAC 合法请求；命令全部写死，不拼接用户输入。

## 5. 文件所有权（严禁交叉改动）

- 子智能体 A（后端）：server/routes/drive.js、server/routes/deploy.js（新建）、server/index.js、.env.example、/etc/nginx/sites-enabled/blog（限 client_max_body_size）。
- 子智能体 B（前端）：public/index.html（唯一所有者）；可新增 public/theme.css、public/favicon。
- 子智能体 C（仓库/文档）：README.md、docs/blog2-design.md、deploy.sh、deploy/run.sh、package.json（version→2.0.0, scripts）、.gitignore、webhook 注册脚本。不得改 index.html/drive.js/index.js。
- 谁都不执行 git commit / git push，由总工程师统一提交。

## 6. 验收

1. `curl -s https://linwe.top/api/drive/tree` 与 usage 正常（登录态）；
2. 首页、网盘、音乐、文字、工具页在浏览器无 console 错误；
3. 导航含放映室与 GitHub 且新窗口打开；
4. 上传 ≤1GB 成功、超配额被拒；下载支持断点（Range）；
5. `bash deploy/run.sh` 幂等成功；模拟 webhook 签名失败返回 401；
6. 视觉：纸面底、2px 立体边框、serif 标题、无残留深色方块。

## 7. 约束

- 改任何文件前先 `cp x x.bak2`（本项目历史用 .bak，允许）。
- 不提交 data/、uploads/、node_modules/、.env。
- 服务器磁盘已腾出（AstrBot 缓存清理），但网盘配额 8GB 仍要守。
- 时区 Asia/Shanghai。
