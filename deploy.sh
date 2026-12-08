#!/bin/bash
# ================================================
# 博客部署脚本 - Ubuntu VPS
# 运行方式: chmod +x deploy.sh && ./deploy.sh
# ================================================

set -e

echo "🐱 博客部署脚本开始..."

# 检查 Node.js
if ! command -v node &> /dev/null; then
  echo "📦 安装 Node.js 20..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "✅ Node.js: $(node -v)"

# 安装依赖
echo "📦 安装项目依赖..."
npm install --production

# 创建目录
mkdir -p uploads/pdfs uploads/music/covers data
echo "✅ 目录创建完成"

# 创建 .env 文件（如果不存在）
if [ ! -f .env ]; then
  cp .env.example .env
  echo ""
  echo "⚠️  请编辑 .env 文件填写你的配置："
  echo "   nano .env"
  echo ""
  echo "必填项："
  echo "  SESSION_SECRET  - 随机字符串（安全密钥）"
  echo "  SMTP_HOST       - 邮件服务器地址"
  echo "  SMTP_PORT       - 邮件服务器端口"
  echo "  SMTP_USER       - 邮件账号"
  echo "  SMTP_PASS       - 邮件密码/授权码"
  echo "  SITE_URL        - 你的域名，例: https://yourdomain.com"
  echo ""
  read -p "按回车继续（请先配置好 .env 再运行服务）..."
fi

# 检查 PM2
if ! command -v pm2 &> /dev/null; then
  echo "📦 安装 PM2..."
  sudo npm install -g pm2
fi

# 启动服务
echo "🚀 启动博客服务..."
pm2 stop blog 2>/dev/null || true
pm2 start server/index.js --name blog --env production
pm2 save
pm2 startup 2>/dev/null || true

echo ""
echo "✅ 部署完成！"
echo "📍 博客运行在: http://localhost:3000"
echo ""
echo "常用命令："
echo "  pm2 status        - 查看运行状态"
echo "  pm2 logs blog     - 查看日志"
echo "  pm2 restart blog  - 重启服务"
echo ""
echo "═══════════════════════════════════════════════════════════"
echo "🔧 绑域名后要「直接访问」不带 :3000，必须配置 Nginx 反代："
echo "   1. 编辑 nginx.conf，把 yourdomain.com 改成你的域名"
echo "   2. sudo cp nginx.conf /etc/nginx/sites-available/blog"
echo "   3. sudo ln -sf /etc/nginx/sites-available/blog /etc/nginx/sites-enabled/"
echo "   4. sudo nginx -t && sudo systemctl reload nginx"
echo "   未装 Nginx: sudo apt install nginx"
echo "═══════════════════════════════════════════════════════════"
