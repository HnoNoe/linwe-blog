#!/usr/bin/env bash
# ============================================================
# 注册 / 更新 GitHub 仓库 Webhook（幂等）
#   已存在相同 URL 的 hook -> PATCH 更新；否则 POST 新建
#
# 用法：
#   GITHUB_TOKEN=ghp_xxx bash scripts/register-webhook.sh
#   bash scripts/register-webhook.sh --token ghp_xxx [--url ...] [--repo ...]
#
# secret 优先级：--secret > 环境变量 DEPLOY_SECRET > 仓库 .env 的 DEPLOY_SECRET
# 依赖：curl、python3
# ============================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="${REPO:-HnoNoe/linwe-blog}"
URL="${HOOK_URL:-https://linwe.top/api/deploy}"
TOKEN="${GITHUB_TOKEN:-}"
SECRET="${DEPLOY_SECRET:-}"
ENV_FILE="$ROOT_DIR/.env"

while [ $# -gt 0 ]; do
  case "$1" in
    --token)    TOKEN="$2";    shift 2 ;;
    --secret)   SECRET="$2";   shift 2 ;;
    --url)      URL="$2";      shift 2 ;;
    --repo)     REPO="$2";     shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    -h|--help)
      sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "未知参数：$1（--help 查看用法）"; exit 2 ;;
  esac
done

if [ -z "$TOKEN" ]; then
  echo "缺少 GitHub token：请用 --token 或 GITHUB_TOKEN 环境变量提供" >&2
  exit 1
fi

if [ -z "$SECRET" ] && [ -f "$ENV_FILE" ]; then
  SECRET="$(grep -E '^DEPLOY_SECRET=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true)"
fi
if [ -z "$SECRET" ]; then
  echo "缺少 DEPLOY_SECRET：请用 --secret、环境变量，或在 $ENV_FILE 中配置" >&2
  exit 1
fi

API="https://api.github.com/repos/$REPO/hooks"
AUTH=(
  -H "Authorization: Bearer $TOKEN"
  -H "Accept: application/vnd.github+json"
  -H "X-GitHub-Api-Version: 2022-11-28"
  -H "Content-Type: application/json"
)

echo "仓库：$REPO"
echo "URL ：$URL"

HOOKS="$(curl -sS -f "${AUTH[@]}" "$API")" || {
  echo "获取 webhook 列表失败（检查 token 权限与仓库名）" >&2
  exit 1
}

EXISTING_ID="$(HOOKS_JSON="$HOOKS" WANT_URL="$URL" python3 - <<'PY'
import json, os
try:
    hooks = json.loads(os.environ["HOOKS_JSON"])
except Exception:
    hooks = []
for h in hooks:
    if (h.get("config") or {}).get("url") == os.environ["WANT_URL"]:
        print(h.get("id"))
        break
PY
)"

PAYLOAD="$(HOOK_URL="$URL" HOOK_SECRET="$SECRET" python3 - <<'PY'
import json, os
print(json.dumps({
    "name": "web",
    "active": True,
    "events": ["push"],
    "config": {
        "url": os.environ["HOOK_URL"],
        "content_type": "json",
        "secret": os.environ["HOOK_SECRET"],
        "insecure_ssl": "0",
    },
}))
PY
)"

if [ -n "$EXISTING_ID" ]; then
  echo "已存在指向该 URL 的 webhook（id=$EXISTING_ID），执行 PATCH 更新…"
  RESP="$(curl -sS -X PATCH "${AUTH[@]}" -d "$PAYLOAD" "$API/$EXISTING_ID")"
  ACTION="updated"
else
  echo "未找到同 URL webhook，执行 POST 新建…"
  RESP="$(curl -sS -X POST "${AUTH[@]}" -d "$PAYLOAD" "$API")"
  ACTION="created"
fi

RESP_JSON="$RESP" ACTION="$ACTION" python3 - <<'PY'
import json, os
try:
    d = json.loads(os.environ["RESP_JSON"])
except Exception:
    print("响应不是 JSON：" + os.environ["RESP_JSON"][:500], file=__import__("sys").stderr)
    raise SystemExit(1)
if "id" not in d:
    print("注册失败：" + json.dumps(d, ensure_ascii=False)[:800], file=__import__("sys").stderr)
    raise SystemExit(1)
print("ok: %s id=%s url=%s events=%s active=%s" % (
    os.environ["ACTION"], d["id"],
    (d.get("config") or {}).get("url"), d.get("events"), d.get("active")))
PY
