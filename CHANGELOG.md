# 更新日志

版本号规则：主版本.次版本.修订号 + 标签（alpha/beta/stable）

---

## [2.0.0] - 2026-12-08 · 纸面视觉 / 网盘 2.0 / 自动部署

### 新增
- **纸面视觉（screenroom 移植）**：`--paper/--panel/--ink/--accent` 一套 token，0 圆角、2px 立体边框（上左高光、下右暗边）、serif 标题、纸纹底；夜间模式保留为可选第二态，音乐播放器封面区继续使用深色 `--stage`
- **导航**：新增「放映室」「GitHub」外链（`target="_blank" rel="noopener"`），首页新增两块传送门卡片
- **网盘 2.0**：面包屑、搜索、容量条、文件类型图标、重命名/移动、图片/PDF/文本预览、Range 断点下载、多文件上传进度；配额 8GB、单文件 1GB，超限返回 413
- **自动部署**：GitHub push → `POST /api/deploy`（HMAC-SHA256 验签）→ `deploy/run.sh`（pull → 按需 `npm ci` → `pm2 restart` → 写日志）
- 新增 `deploy/run.sh`、`docs/webhook-setup.md`、`scripts/register-webhook.sh`

### 变更
- `package.json`：版本 `1.0.0` → `2.0.0`；新增 `deploy` / `deploy:first` 脚本；声明 `engines.node >= 18`
- `deploy.sh`：由「一键安装」改为**服务器首次部署**入口（`--check` 只体检），日常更新指向 `deploy/run.sh`
- `README.md`：重写（简介、目录结构、本地开发、部署、Webhook、网盘配额、常用命令、排错）
- `.gitignore`：补充 `public/*.bak*`、`deploy/last-deploy.log`、`*.tmp`

### 移除
- 过时备份文件：`public/index.html.bak.cv`、`public/index.html.bak.cv2`、`server/index.js.bak.cv`

### 依赖与环境
- Node.js 20 LTS、npm 10；生产依赖用 `npm ci --omit=dev` 安装
- 新增环境变量 `DEPLOY_SECRET`（32 字节 hex，用于 Webhook 验签）

---

## [1.0.4alpha] - 视觉大改

### 变更
- **右下角与 Hero 装饰**：将原先「函数绘图画猫」改为**圆形点阵抖动图案**
  - 全页右下角背景（`#cat-bg`）：多圈圆点阵 + 轻微抖动动画
  - 顶部 Hero 区右下角（`#hero-cat`）：同风格圆形点阵，与整体风格统一
- 保留原有格线纹理与配色，仅替换图形元素

---

## [1.0.3alpha] - 音乐管理

### 新增
- **文件夹化管理音乐**：管理员可新建 / 重命名 / 删除「文件夹」，将曲目归类
- **曲目直接编辑**：管理员可编辑标题、艺术家、专辑、所在文件夹
- 后端：`music_folders` 表，`music.folder_id` / `music.sort_order`，文件夹 CRUD 与 `PATCH /api/music/:id`
- 前端：按文件夹分组展示，曲目编辑弹窗、新建/重命名/删除文件夹

### 移除
- 旧版按专辑名+艺人自动分组的逻辑与专辑/列表视图切换

---

## [1.0.0] - 初始版本

- 博客首页、精选文字、精选音乐、我的工具
- 用户注册/登录、邀请码、邮箱验证
- 音乐上传与播放、PDF 上传与阅读
