#!/usr/bin/env bash
# ============================================================
# 博客 2.0 自动部署脚本
#   GitHub push -> POST /api/deploy -> 本脚本
#   手动执行：bash /root/blog/deploy/run.sh
#
# 流程：git pull --ff-only -> package-lock 变化则 npm ci --omit=dev
#       -> pm2 restart blog -> 追加带时间戳日志 deploy/last-deploy.log
# 特性：set -euo pipefail、flock 防并发、幂等、失败不重启服务
# ============================================================
set -euo pipefail
export TZ="${TZ:-Asia/Shanghai}"

SELF="$(readlink -f "$0" 2>/dev/null || echo "$0")"
APP_DIR="${APP_DIR:-/root/blog}"
BRANCH="${DEPLOY_BRANCH:-main}"
LOG_DIR="$APP_DIR/deploy"
LOG_FILE="$LOG_DIR/last-deploy.log"
LOCK_FILE="/tmp/blog-deploy.lock"
MAX_LOG_BYTES=$((5 * 1024 * 1024))
HEALTH_URL="http://127.0.0.1:3000/"
HEALTH_TRIES=15

mkdir -p "$LOG_DIR"

ts() { date '+%Y-%m-%d %H:%M:%S %z'; }
log() {
  printf '[%s] %s\n' "$(ts)" "$*" >>"$LOG_FILE"
  printf '%s\n' "$*"
}

# 日志超过 5MB 时保留最近 2000 行，避免无限增长
if [ -f "$LOG_FILE" ] && [ "$(stat -c%s "$LOG_FILE" 2>/dev/null || echo 0)" -gt "$MAX_LOG_BYTES" ]; then
  tail -n 2000 "$LOG_FILE" >"$LOG_FILE.tmp" && mv "$LOG_FILE.tmp" "$LOG_FILE"
fi

# 若由 Node（/api/deploy）拉起，属于 blog 进程的后代；
# pm2 restart 会 treekill 整个进程树，把本脚本一起杀掉（日志会断在 restart 之后）。
# 先用 double-fork + setsid 脱离进程树，再执行真正的部署动作。
PARENT_COMM="$(cat "/proc/$PPID/comm" 2>/dev/null || true)"
[ -n "$PARENT_COMM" ] || PARENT_COMM="$(ps -o comm= -p "$PPID" 2>/dev/null | tr -d " " || true)"
case "$PARENT_COMM" in node*) ESCAPE_NEEDED=1 ;; *) ESCAPE_NEEDED=0 ;; esac
if [ "${DEPLOY_ESCAPED:-0}" != "1" ] && [ "$ESCAPE_NEEDED" = "1" ]; then
  export DEPLOY_ESCAPED=1
  log "检测到由 webhook 进程拉起，转入独立会话执行（避免 pm2 treekill 中断）"
  ( setsid bash "$SELF" </dev/null >/dev/null 2>>"$LOG_FILE" & )
  exit 0
fi

# 同一时刻只允许一个部署（等锁最多 300 秒，避免 webhook 连发时并发 pull）
exec 9>"$LOCK_FILE"
if ! flock -w 300 9; then
  log "SKIP: 另一个部署仍占用锁 $LOCK_FILE，本次退出"
  exit 0
fi

cd "$APP_DIR"

log "=== deploy start (pid $$, branch $BRANCH) ==="

OLD_HEAD="$(git rev-parse HEAD)"
OLD_SUBJECT="$(git log -1 --pretty=%s)"
LOCK_SUM_BEFORE="$(sha256sum package-lock.json 2>/dev/null | awk '{print $1}' || echo none)"
log "before: ${OLD_HEAD:0:8} $OLD_SUBJECT"

# 只提示，不强拉；若与远端冲突，下面的 pull 会失败并中止
if ! git diff --quiet || ! git diff --cached --quiet; then
  log "WARN: 工作树存在未提交的 tracked 改动；若与远端修改冲突，pull 将失败且不会强拉"
fi

if ! git pull --ff-only origin "$BRANCH" >>"$LOG_FILE" 2>&1; then
  log "ERROR: git pull --ff-only 失败（常见原因：本地改动与远端冲突）。已中止，服务未重启。"
  exit 1
fi

NEW_HEAD="$(git rev-parse HEAD)"
LOCK_SUM_AFTER="$(sha256sum package-lock.json 2>/dev/null | awk '{print $1}' || echo none)"

if [ "$OLD_HEAD" = "$NEW_HEAD" ]; then
  log "HEAD 未变化（已是最新：${NEW_HEAD:0:8}）"
else
  log "after:  ${NEW_HEAD:0:8} $(git log -1 --pretty=%s)"
fi

if [ "$LOCK_SUM_BEFORE" != "$LOCK_SUM_AFTER" ]; then
  log "package-lock.json 有变化 -> 执行 npm ci --omit=dev"
  if ! npm ci --omit=dev >>"$LOG_FILE" 2>&1; then
    log "ERROR: npm ci --omit=dev 失败，已中止，服务保持旧进程"
    exit 1
  fi
  log "依赖安装完成"
else
  log "package-lock.json 无变化 -> 跳过 npm ci"
fi

if pm2 describe blog >/dev/null 2>&1; then
  log "pm2 restart blog"
  if ! pm2 restart blog >>"$LOG_FILE" 2>&1; then
    log "ERROR: pm2 restart blog 失败"
    exit 1
  fi
else
  log "pm2 中无 blog 进程 -> 首次启动"
  pm2 start server/index.js --name blog >>"$LOG_FILE" 2>&1
fi

pm2 save >>"$LOG_FILE" 2>&1 || log "WARN: pm2 save 失败（不影响本次服务）"

# 健康检查：最多等 15 秒
HEALTH_OK=0
for _ in $(seq 1 "$HEALTH_TRIES"); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$HEALTH_URL" || true)"
  if [ "$CODE" = "200" ]; then HEALTH_OK=1; break; fi
  sleep 1
done
if [ "$HEALTH_OK" = "1" ]; then
  log "健康检查通过：$HEALTH_URL -> 200"
else
  log "WARN: 健康检查未通过（$HEALTH_URL），请查看：pm2 logs blog --lines 100"
fi

log "=== deploy done: ${OLD_HEAD:0:8} -> ${NEW_HEAD:0:8} ==="
