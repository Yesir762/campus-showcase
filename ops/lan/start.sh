#!/usr/bin/env bash
# 本机局域网访问启动脚本（开发模式，数据走本机 .wrangler 里的 D1 / R2 模拟存储）。
# 用法：bash ops/lan/start.sh     停止：Ctrl+C
set -euo pipefail
cd "$(dirname "$0")/../.."

PORT="${PORT:-5173}"

lan_ip() {
  local iface ip
  for iface in $(ifconfig -l); do
    ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
    case "${ip:-}" in
      192.168.*|10.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) printf '%s' "$ip"; return 0 ;;
    esac
  done
  printf '127.0.0.1'
}

IP="$(lan_ip)"
printf '前台  http://%s:%s/\n' "$IP" "$PORT"
printf '后台  http://%s:%s/admin\n' "$IP" "$PORT"
printf '本机  http://127.0.0.1:%s/\n\n' "$PORT"

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  printf '端口 %s 已在监听，无需重复启动。占用进程：\n' "$PORT"
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN | tail -n +2 | awk '{print "  " $1 "  pid=" $2}'
  exit 0
fi

printf '正在启动开发服务器（首次编译约 10–30 秒）…\n'
exec node node_modules/vinext/dist/cli.js dev --port "$PORT" --hostname 0.0.0.0
