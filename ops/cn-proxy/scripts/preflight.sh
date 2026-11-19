#!/usr/bin/env bash
# =============================================================================
#  上线前预检 —— 必须在代理服务器上执行
#
#  这一步决定「反向代理是否可行」：如果本机出口 IP 访问源站被 Cloudflare
#  拦截（403 / Attention Required），那么任何 DNS 切换都没有意义，必须先换 IP。
#
#  用法：
#      ./preflight.sh
#      ./preflight.sh https://campus-scenery-3d.yesir2333.chatgpt.site
#      ORIGIN_URL=https://... ./preflight.sh
#
#  退出码：0 全部通过；1 存在致命问题
# =============================================================================
set -uo pipefail

ORIGIN_URL="${1:-${ORIGIN_URL:-https://campus-scenery-3d.yesir2333.chatgpt.site}}"
ORIGIN_URL="${ORIGIN_URL%/}"
ORIGIN_HOST="$(printf '%s' "$ORIGIN_URL" | sed -E 's#^https?://##; s#/.*$##')"

UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

fatal=0
pass() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$*"; fatal=1; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
head_() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# 统一请求：$1=URL，其余为额外 curl 参数
# 输出 "<状态码> <TTFB> <总耗时>"；响应体与响应头分别在 $TMP/last.body / last.h
http() {
	local url="$1"; shift
	curl -sS -o "$TMP/last.body" -D "$TMP/last.h" \
		-w '%{http_code} %{time_starttransfer} %{time_total}' \
		--max-time 60 -A "$UA" "$@" "$url" 2>/dev/null || printf '000 0 0'
}

printf '预检目标：%s\n' "$ORIGIN_URL"
printf '本机出口 IP：'
EGRESS=""
for svc in https://api.ipify.org https://ifconfig.me/ip https://api.ip.sb/ip; do
	EGRESS="$(curl -sS --max-time 8 "$svc" 2>/dev/null | tr -d '[:space:]')"
	[ -n "$EGRESS" ] && break
done
printf '%s\n' "${EGRESS:-(获取失败，可忽略)}"

# ---------------------------------------------------------------------------
head_ "1. DNS 解析"
IPS=""
if command -v getent >/dev/null 2>&1; then
	IPS="$(getent ahostsv4 "$ORIGIN_HOST" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ')"
fi
if [ -z "${IPS// /}" ] && command -v dig >/dev/null 2>&1; then
	IPS="$(dig +short A "$ORIGIN_HOST" 2>/dev/null | tr '\n' ' ')"
fi
if [ -n "${IPS// /}" ]; then pass "解析到 $IPS"; else fail "无法解析 $ORIGIN_HOST"; fi

# ---------------------------------------------------------------------------
head_ "2. 源站可达性与 WAF 判定（最关键）"
read -r CODE TTFB TOTAL <<< "$(http "$ORIGIN_URL/" \
	-H 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' \
	-H 'Accept-Language: zh-CN,zh;q=0.9,en;q=0.8')"

BLOCKED=0
if grep -qiE 'attention required|you have been blocked|cf-error-details|unable to access' "$TMP/last.body" 2>/dev/null; then
	BLOCKED=1
fi

case "$CODE" in
	200) pass "HTTP 200，源站接受本机 IP" ;;
	403)
		if [ "$BLOCKED" = "1" ]; then
			fail "被 Cloudflare 拦截（403 + 阻断页）：本机 IP 无法访问源站，代理方案不成立"
			warn "换机房/换 IP 段后重试；若所有机房都 403，说明是账号级策略，需要联系站点托管方"
		else
			fail "HTTP 403，响应体不是已知 CF 阻断页，需人工查看响应"
		fi
		;;
	000) fail "连接失败或超时：检查出网、DNS、防火墙" ;;
	5*)  fail "源站 ${CODE}：源站自身异常，暂不适合切入" ;;
	*)   warn "HTTP ${CODE}（非 200），需人工确认" ;;
esac

printf '     TTFB %.3fs | 总计 %.3fs\n' "$TTFB" "$TOTAL" 2>/dev/null
awk -v t="$TTFB" 'BEGIN{ if (t+0 > 1.5) printf "     \033[33m!\033[0m TTFB > 1.5s，链路偏慢\n" }'
grep -qiE '^server: *cloudflare' "$TMP/last.h" 2>/dev/null && pass "上游为 Cloudflare 边缘"

# ---------------------------------------------------------------------------
head_ "3. TLS 与证书"
TLS_OK=0
if command -v openssl >/dev/null 2>&1; then
	TLS_OUT="$(echo | openssl s_client -connect "$ORIGIN_HOST:443" -servername "$ORIGIN_HOST" 2>&1 || true)"
	if printf '%s' "$TLS_OUT" | grep -qE 'Verify return code: 0'; then
		pass "SNI=$ORIGIN_HOST 证书链校验通过"
		TLS_OK=1
	elif printf '%s' "$TLS_OUT" | grep -qE 'Verify return code:'; then
		warn "$(printf '%s' "$TLS_OUT" | grep -E 'Verify return code:' | head -1)"
	else
		warn "openssl 未能完成握手（可忽略，下面用 curl 复核）"
	fi
fi
if [ "$TLS_OK" = "0" ]; then
	SV="$(curl -sS -o /dev/null -w '%{ssl_verify_result}' --max-time 20 "$ORIGIN_URL/" 2>/dev/null)"
	[ "$SV" = "0" ] && pass "curl 证书校验通过" || warn "证书校验结果 ${SV:-未知}"
fi

# ---------------------------------------------------------------------------
head_ "4. 页面 / 资源 / Range（206）"
read -r HC _ _ <<< "$(http "$ORIGIN_URL/")"
SCENE_PATH=""
ASSET_PATH=""
if [ "$HC" = "200" ]; then
	SCENE_PATH="$(grep -oE '/scenes/[A-Za-z0-9_-]+' "$TMP/last.body" 2>/dev/null | head -1)"
	ASSET_PATH="$(grep -oE '/api/assets/[A-Za-z0-9_-]+/[^"[:space:]'"'"']+' "$TMP/last.body" 2>/dev/null | head -1)"
	if [ -n "$SCENE_PATH" ]; then
		read -r SC _ _ <<< "$(http "$ORIGIN_URL$SCENE_PATH")"
		[ "$SC" = "200" ] && pass "场景页 $SCENE_PATH -> 200" || warn "场景页 $SCENE_PATH -> $SC"
	else
		warn "首页未解析出场景链接"
	fi
else
	warn "首页非 200，跳过页面与 Range 检查"
fi

ASSET_OK=""
if [ -n "$ASSET_PATH" ]; then
	read -r AC _ _ <<< "$(http "$ORIGIN_URL$ASSET_PATH" -H 'Range: bytes=0-1023')"
	ASSET_OK="$AC"
	if [ "$AC" = "206" ]; then
		pass "Range 生效：206"
		grep -qi '^content-range:' "$TMP/last.h" && pass "$(grep -i '^content-range:' "$TMP/last.h" | tr -d '\r')" || warn "缺 Content-Range"
		grep -qi '^accept-ranges:' "$TMP/last.h" && pass "Accept-Ranges 存在" || warn "缺 Accept-Ranges"
		grep -qi '^content-length:' "$TMP/last.h" && pass "$(grep -i '^content-length:' "$TMP/last.h" | tr -d '\r')" || warn "缺 Content-Length"
	else
		warn "资源 Range 请求返回 ${AC}（可能是未公开发布的资源，需登录后测）"
	fi
fi

read -r MC _ _ <<< "$(http "$ORIGIN_URL/models/yujiatou-test-v2/streamed/0_1/meta.json")"
case "$MC" in
	200|206) pass "打包模型 /models/* 可读（${MC}）" ;;
	404)     warn "示例模型路径不存在，仅作参考" ;;
	*)       warn "打包模型返回 $MC" ;;
esac

# ---------------------------------------------------------------------------
head_ "5. 上传出口（8 MiB 分片能否到达源站）"
UP_CODE="$(head -c 8388608 /dev/zero 2>/dev/null | \
	curl -sS -o /dev/null -w '%{http_code}' --max-time 180 -A "$UA" \
	-X POST -H 'Content-Type: application/octet-stream' --data-binary @- \
	"$ORIGIN_URL/api/admin/uploads/__probe__/1" 2>/dev/null || echo 000)"
case "$UP_CODE" in
	401|403) pass "8 MiB 请求体到达源站并返回鉴权拒绝（${UP_CODE}），体积链路可用" ;;
	413)     fail "8 MiB 被拒绝（413）：源站套餐请求体上限不足，需下调 PART_SIZE" ;;
	000)     fail "8 MiB 上传失败或超时" ;;
	*)       warn "上传探测返回 ${UP_CODE}（非预期，可人工确认）" ;;
esac

# ---------------------------------------------------------------------------
head_ "6. 下行业务带宽（取 8 MiB 实测）"
if [ "${ASSET_OK:-}" = "206" ] || [ "${ASSET_OK:-}" = "200" ]; then
	BW="$(curl -sS -o /dev/null -w '%{speed_download}' --max-time 120 -A "$UA" \
		-H 'Range: bytes=0-8388607' "$ORIGIN_URL$ASSET_PATH" 2>/dev/null)"
	BW="${BW%%.*}"
	if [ -n "${BW:-}" ] && [ "${BW:-0}" -gt 0 ] 2>/dev/null; then
		awk -v s="$BW" 'BEGIN{ printf "     约 %.2f MB/s (%.1f Mbps)\n", s/1048576, s*8/1000000 }'
		awk -v s="$BW" 'BEGIN{ if (s*8/1000000 < 10) printf "     \033[33m!\033[0m 低于 10 Mbps，模型首屏会明显偏慢\n" }'
	else
		warn "测速失败"
	fi
else
	warn "无可用公开资源，跳过本项（代理上线后用 verify.sh 复测）"
fi

printf '\n'
if [ "$fatal" -eq 0 ]; then
	printf '\033[32m预检通过，可以继续部署 nginx。\033[0m\n'
	exit 0
else
	printf '\033[31m预检未通过：先解决上面标 ✗ 的问题，不要切换 DNS。\033[0m\n'
	exit 1
fi
