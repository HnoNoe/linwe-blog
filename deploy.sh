#!/usr/bin/env bash
# ============================================================
# 博客 2.0 —— 服务器「首次部署」入口
#
# 日常更新请不要用本脚本，改用：
#     bash /root/blog/deploy/run.sh
# （push 到 GitHub 后，webhook 也会自动调用它）
#
# 本脚本只在一台全新服务器上执行一次，负责：
#   1. 检查 Node.js >= 18 与 pm2
#   2. 缺少 .env 时从 .env.example 复制（之后需手工补全密钥）
#   3. 创建 uploads/ data/ deploy/ 目录
#   4. npm ci --omit=dev 安装生产依赖
#   5. pm2 启动 / 重启 blog 并保存进程列表
#
# 用法：
#   bash deploy.sh           # 执行首次部署
#   bash deploy.sh --check   # 只做环境检查，不改动任何文件
# ============================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

CHECK_ONLY=0
case "${1:-}" in
  --check|-c) CHECK_ONLY=1 ;;
  --help|-h)
    sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
esac

echo "== 博客 2.0 首次部署检查 =="

command -v node >/dev/null 2>&1 || { echo "缺少 Node.js，请先安装 Node.js >= 18"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Node.js 版本过低：$(node -v)，需要 >= 18"; exit 1
fi
echo "Node.js $(node -v) / npm $(npm -v)"

command -v pm2 >/dev/null 2>&1 || { echo "缺少 pm2，请执行：npm i -g pm2"; exit 1; }
echo "pm2 $(pm2 -v)"

if [ "$CHECK_ONLY" = "1" ]; then
  echo "检查通过（--check 模式，未做任何改动）"
  exit 0
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "已从 .env.example 生成 .env，请补全 SESSION_SECRET / SMTP_* / DEPLOY_SECRET 后重启服务"
fi

mkdir -p uploads/pdfs uploads/music/covers data deploy
echo "目录就绪：uploads/ data/ deploy/"

echo "安装生产依赖（npm ci --omit=dev）..."
npm ci --omit=dev

if pm2 describe blog >/dev/null 2>&1; then
  pm2 restart blog --update-env
else
  pm2 start server/index.js --name blog
fi
pm2 save || true

echo
echo "首次部署完成。后续更新只需："
echo "  bash deploy/run.sh    # 手动"
echo "  git push              # 或由 GitHub webhook 自动触发"
