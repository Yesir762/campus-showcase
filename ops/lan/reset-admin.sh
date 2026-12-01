#!/usr/bin/env bash
# 重置本地管理员口令（口令从终端读取，不回显、不落盘、不进命令历史）。
# 用法：bash ops/lan/reset-admin.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

SITE_URL="${SITE_URL:-http://127.0.0.1:5173}"
ADMIN_USERNAME="${ADMIN_USERNAME:-Yesir2333}"

if [ ! -f .dev.vars ]; then
  printf '未找到 .dev.vars，无法读取 ADMIN_SETUP_TOKEN\n' >&2
  exit 1
fi
ADMIN_SETUP_TOKEN="$(grep -m1 '^ADMIN_SETUP_TOKEN=' .dev.vars | cut -d= -f2- || true)"
if [ -z "$ADMIN_SETUP_TOKEN" ]; then
  printf '.dev.vars 中没有 ADMIN_SETUP_TOKEN\n' >&2
  exit 1
fi

if ! curl -fsS --max-time 5 "$SITE_URL/api/admin/status" >/dev/null 2>&1; then
  printf '站点未运行：%s\n请先执行 bash ops/lan/start.sh\n' "$SITE_URL" >&2
  exit 1
fi

printf '为管理员 %s 设置新口令（输入不回显，回车确认）：' "$ADMIN_USERNAME" >&2
read -rs PASSWORD
printf '\n' >&2
if [ -z "$PASSWORD" ]; then
  printf '口令为空，已取消\n' >&2
  exit 1
fi

printf '%s' "$PASSWORD" | SITE_URL="$SITE_URL" ADMIN_SETUP_TOKEN="$ADMIN_SETUP_TOKEN" ADMIN_USERNAME="$ADMIN_USERNAME" \
  node scripts/admin/reset-password.mjs
