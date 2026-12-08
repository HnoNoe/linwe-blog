# 🐱 个人博客系统

灰黑色极简风格，蓝紫刻痕 UI，猫猫半脸背景装饰。

## 技术栈
- **后端**: Node.js + Express + SQLite (better-sqlite3)
- **会话**: express-session + SQLite 持久化
- **文件**: multer（本地磁盘存储）
- **音乐**: music-metadata（自动读取 ID3 标签）
- **邮件**: nodemailer（SMTP）
- **前端**: 原生 HTML/CSS/JS 单页应用

---

## 快速部署（Ubuntu VPS）

### 1. 上传项目到服务器

```bash
# 本地打包
zip -r blog.zip blog/ --exclude "*/node_modules/*"

# 上传到服务器
scp blog.zip user@your-server:/home/user/

# 服务器上解压
ssh user@your-server
unzip blog.zip
cd blog
```

### 2. 配置环境变量

```bash
cp .env.example .env
nano .env
```

填写以下内容：

```env
PORT=3000
NODE_ENV=production
SESSION_SECRET=随机生成一串字符串

# SMTP 配置示例（以 QQ 邮箱为例）
SMTP_HOST=smtp.qq.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your_qq@qq.com
SMTP_PASS=your_authorization_code   # QQ邮箱需开启SMTP并使用授权码

# 以 163 邮箱为例
# SMTP_HOST=smtp.163.com
# SMTP_PORT=465
# SMTP_SECURE=true
# SMTP_USER=your@163.com
# SMTP_PASS=your_authorization_code

SITE_URL=https://yourdomain.com
```

### 3. 运行部署脚本

```bash
chmod +x deploy.sh
./deploy.sh
```

脚本会自动：
- 安装 Node.js 20（如未安装）
- 安装项目依赖
- 启动 PM2 管理进程
- 设置开机自启

---

## 绑域名后直接访问（必须配置 Nginx）

应用只监听 **3000 端口**。浏览器访问域名默认是 80 端口，所以**绑域名后要想不带 `:3000` 直接访问，必须用 Nginx 做反向代理**。

1. 安装 Nginx（未安装时）：
   ```bash
   sudo apt install nginx -y
   ```
2. 把项目里的 `nginx.conf` 中 `yourdomain.com` 改成你的域名，然后拷贝到 Nginx 配置目录：
   ```bash
   sudo cp nginx.conf /etc/nginx/sites-available/blog
   sudo ln -sf /etc/nginx/sites-available/blog /etc/nginx/sites-enabled/
   ```
3. 检查配置并重载 Nginx：
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

完成后用 `http://你的域名` 即可访问，无需加 `:3000`。

### HTTPS（Let's Encrypt）

```bash
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d yourdomain.com
```

---

## 首次使用

### 创建管理员账号
1. 打开博客网站
2. 点击右上角「登录 / 注册」
3. 切换到「注册」标签
4. 填写：
   - 用户名：你的昵称
   - 邮箱：你的邮箱
   - 密码：至少6位
   - **邀请码：`4572095`**（内置管理员邀请码，只能用一次）
5. 查收验证邮件并点击验证
6. 登录后拥有全部管理权限

### 为朋友创建邀请码
登录后在管理面板（暂通过 API）创建邀请码，朋友使用该码注册后获得「朋友」权限（可收听音乐、下载文件、使用工具，但不能编辑内容）。

---

## 功能说明

| 功能 | 管理员 | 朋友 |
|------|--------|------|
| 查看日记 | ✅ | ✅ |
| 写/编辑日记 | ✅ | ❌ |
| 修改公告 | ✅ | ❌ |
| 上传/删除 PDF | ✅ | ❌ |
| 阅读/下载 PDF | ✅ | ✅ |
| 上传/删除音乐 | ✅ | ❌ |
| 收听音乐 | ✅ | ✅ |
| 添加/删除工具 | ✅ | ❌ |
| 使用工具链接 | ✅ | ✅ |

---

## 音乐文件夹监听（自动扫描，可选扩展）

当前版本需要通过网页界面上传音乐。
如果你想直接往 `uploads/music/` 扔文件自动识别，可以添加 chokidar 文件监听（后续扩展）。

---

## 文件结构

```
blog/
├── server/
│   ├── index.js          # 主入口
│   ├── db.js             # 数据库
│   ├── email.js          # 邮件
│   ├── middleware.js      # 权限中间件
│   └── routes/
│       ├── auth.js        # 登录注册
│       ├── home.js        # 公告+日记
│       ├── pdfs.js        # PDF 管理
│       ├── music.js       # 音乐管理
│       ├── tools.js       # 工具管理
│       └── admin.js       # 管理后台
├── public/
│   ├── index.html         # 前端单页应用
│   └── default-cover.svg  # 默认专辑封面
├── uploads/
│   ├── music/             # 音乐文件
│   │   └── covers/        # 专辑封面
│   └── pdfs/              # PDF 文件
├── data/
│   ├── blog.db            # SQLite 数据库
│   └── sessions.db        # 会话存储
├── .env                   # 环境变量（不提交 git）
├── .env.example           # 环境变量模板
├── deploy.sh              # 一键部署脚本
└── nginx.conf             # Nginx 配置
```

---

## 常用命令

```bash
pm2 status          # 查看服务状态
pm2 logs blog       # 实时日志
pm2 restart blog    # 重启
pm2 stop blog       # 停止
```
