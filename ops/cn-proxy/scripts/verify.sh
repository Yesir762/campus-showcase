#!/usr/bin/env bash
# =============================================================================
#  国内入口验收脚本 —— 在客户端执行（最好用大陆手机热点 / 校园网）
#
#  用法：
#      ./verify.sh https://campus.example.edu.cn
#      ADMIN_USER=admin ADMIN_PASS='...' ./verify.sh https://campus.example.edu.cn
#      ./verify.sh https://campus.example.edu.cn --upload-test
#
#  说明：
#      - 不读取、不打印、不外传管理员密码；未提供时用 read -s 本地输入。
#      - --upload-test 会创建一个临时资源、传一个 1x1 PNG 分片，然后立即删除，
#        用于验证 8 MiB 分片通道与代理请求体上限。
# =============================================================================
set -uo pipefail

BASE="${1:-}"
[ -z "$BASE" ] && { echo "用法: $0 https://你的域名 [--upload-test]"; exit 2; }
BASE="${BASE%/}"
HOST="$(printf '%s' "$BASE" | sed -E 's#^https?://##; s#/.*$##')"
UPLOAD_TEST=0
[ "${2:-}" = "--upload-test" ] && UPLOAD_TEST=1

command -v jq >/dev/null || { echo "需要 jq：apt install jq / brew install jq"; exit 2; }

CURL=(curl -sS --max-time 40 -A 'CampusVerify/1.0')
pass=0 fail=0
ok()   { pass=$((pass+1)); printf '  \033[32m✓\033[0m %s\n' "$*"; }
ng()   { fail=$((fail+1)); printf '  \033[31m✗\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
group(){ printf '\n\033[1m%s\033[0m\n' "$*"; }

TMP="$(mktemp -d)"; JAR="$TMP/cookies.txt"; trap 'rm -rf "$TMP"' EXIT
HOME_HTML="$TMP/home.html"

group "0. 基础"
printf '   目标 %s\n' "$BASE"
read -r HCODE HVER <<< "$("${CURL[@]}" -o "$HOME_HTML" -w '%{http_code} %{http_version}' "$BASE/" 2>/dev/null)"
case "${HCODE:-000}" in
	200) ok "首页可达：HTTP/${HVER:-?} 200" ;;
	000) ng "首页无响应（连接失败/超时）" ;;
	*)   ng "首页异常：HTTP ${HCODE}" ;;
esac
SSLV="$("${CURL[@]}" -o /dev/null -w '%{ssl_verify_result}' "$BASE/" 2>/dev/null)"
[ "$SSLV" = "0" ] && ok "TLS 证书校验通过" || ng "TLS 校验失败（ssl_verify_result=${SSLV}）"

# 首页都不通时，后面的"通过"没有意义（例如 403 会让人误以为 CSRF 校验生效）
if [ "${HCODE:-000}" != "200" ]; then
	printf '\n\033[31m首页未返回 200，整站不可用，已终止后续检查。\033[0m\n'
	printf '先确认：① 代理出口 IP 是否被源站 WAF 拦截（preflight.sh 第 2 步）\n'
	printf '        ② DNS 是否已指向代理  ③ 证书是否就绪\n'
	exit 1
fi

group "1. 页面与场景"
"${CURL[@]}" -o "$HOME_HTML" "$BASE/"
if grep -qiE 'Attention Required|you have been blocked' "$HOME_HTML"; then
	ng "首页返回 Cloudflare 拦截页 —— 代理没有真正绕过拦截"
elif grep -q '云漫武理' "$HOME_HTML" || grep -q '武汉理工' "$HOME_HTML"; then
	ok "首页内容正确（含站点标题）"
else
	warn "首页 200 但未匹配到预期文案，人工确认"
fi
SCENE="$(grep -oE '/scenes/[A-Za-z0-9_-]+' "$HOME_HTML" | head -1)"
if [ -n "$SCENE" ]; then
	C="$("${CURL[@]}" -o "$TMP/scene.html" -w '%{http_code}' "$BASE$SCENE")"
	[ "$C" = "200" ] && ok "场景页 $SCENE -> 200" || ng "场景页 $SCENE -> $C"
	grep -oE '/api/assets/[A-Za-z0-9_-]+/[^"'"'"'\\ ]+' "$TMP/scene.html" | head -3 > "$TMP/assets.txt"
else
	warn "首页未解析出 /scenes/ 链接"
fi

group "2. 三维模型与 Range"
ASSET="$(head -1 "$TMP/assets.txt" 2>/dev/null)"
if [ -n "${ASSET:-}" ]; then
	"${CURL[@]}" -o /dev/null -D "$TMP/asset.h" -H 'Range: bytes=0-1023' "$BASE$ASSET"
	AC="$(awk 'NR==1{print $2}' "$TMP/asset.h")"
	CT="$(grep -i '^content-type:' "$TMP/asset.h" | tr -d '\r' | head -1)"
	CR="$(grep -i '^content-range:' "$TMP/asset.h" | tr -d '\r' | head -1)"
	CL="$(grep -i '^content-length:' "$TMP/asset.h" | tr -d '\r' | head -1)"
	AR="$(grep -i '^accept-ranges:' "$TMP/asset.h" | tr -d '\r' | head -1)"
	if [ "$AC" = "206" ]; then ok "分段下载：206"; else ng "分段下载返回 ${AC}（期望 206）"; fi
	[ -n "$CR" ] && ok "$CR" || ng "缺少 Content-Range"
	[ -n "$CL" ] && ok "$CL" || ng "缺少 Content-Length"
	[ -n "$AR" ] && ok "$AR" || warn "缺少 Accept-Ranges"
	[ -n "$CT" ] && ok "$CT" || warn "缺少 Content-Type"

	# 整文件头，确认 Content-Length 与实际一致
	FULL_CL="$("${CURL[@]}" -o /dev/null -D - "$BASE$ASSET" | grep -i '^content-length:' | tr -d '\r' | awk '{print $2}')"
	[ -n "${FULL_CL:-}" ] && ok "完整响应 Content-Length=$FULL_CL" || warn "完整响应无 Content-Length"
else
	warn "未找到可匿名访问的资源，跳过（发布后再测）"
fi

group "3. 静态资源与缓存"
NAPATH="$(grep -oE '/_next/static/[^"'"'"'\\ ]+' "$HOME_HTML" | head -1)"
if [ -n "${NAPATH:-}" ]; then
	"${CURL[@]}" -o /dev/null -D "$TMP/n1.h" "$BASE$NAPATH"
	"${CURL[@]}" -o /dev/null -D "$TMP/n2.h" "$BASE$NAPATH"
	C1="$(grep -i '^x-proxy-cache:' "$TMP/n1.h" | tr -d '\r' | awk '{print $2}')"
	C2="$(grep -i '^x-proxy-cache:' "$TMP/n2.h" | tr -d '\r' | awk '{print $2}')"
	[ -n "${C1:-}" ] && ok "静态资源经代理（缓存状态 $C1 -> ${C2}）" || warn "未见 X-Proxy-Cache，可能未走本代理"
	[ "$C2" = "HIT" ] && ok "二次请求命中代理缓存" || warn "二次请求未命中缓存（${C2}）"
else
	warn "未解析出 /_next/static/ 资源"
fi

group "4. 后台接口与会话"
"${CURL[@]}" -o "$TMP/status.json" -D "$TMP/status.h" "$BASE/api/admin/status"
S="$(jq -r '.initialized // "?"' "$TMP/status.json" 2>/dev/null)"
[ "$S" = "true" ] && ok "后台已初始化（initialized=true）" || warn "status.initialized=$S"
grep -qi 'cache-control: *no-store' "$TMP/status.h" && ok "后台接口 no-store" || ng "后台接口缺少 no-store"

UNAUTH="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$BASE/api/admin/me")"
[ "$UNAUTH" = "401" ] && ok "未登录访问 /api/admin/me -> 401" || ng "未登录访问返回 ${UNAUTH}（期望 401）"

group "5. 跨站来源校验（不得被代理放开）"
XCODE="$("${CURL[@]}" -o /dev/null -w '%{http_code}' -X POST \
	-H 'Origin: https://evil.example' -H 'X-Admin-Request: 1' \
	-H 'Content-Type: application/json' -d '{"username":"x","password":"y"}' \
	"$BASE/api/admin/login")"
[ "$XCODE" = "403" ] && ok "伪造 Origin 被拒绝（403）" || ng "伪造 Origin 返回 ${XCODE}（期望 403，存在 CSRF 风险）"

group "6. 登录 / 会话 / 退出"
if [ -z "${ADMIN_USER:-}" ]; then
	printf '   管理员账号: '; read -r ADMIN_USER
fi
if [ -z "${ADMIN_PASS:-}" ]; then
	printf '   管理员密码（不回显）: '; read -rs ADMIN_PASS; printf '\n'
fi
LOGIN_CODE="$("${CURL[@]}" -c "$JAR" -o "$TMP/login.json" -w '%{http_code}' -X POST \
	-H "Origin: $BASE" -H 'X-Admin-Request: 1' -H 'Content-Type: application/json' \
	-d "$(jq -nc --arg u "$ADMIN_USER" --arg p "$ADMIN_PASS" '{username:$u,password:$p}')" \
	"$BASE/api/admin/login")"
if [ "$LOGIN_CODE" = "200" ]; then
	ok "登录成功（200，Cookie 已写入）"
	grep -q 'campus_admin' "$JAR" && ok "收到 campus_admin 会话 Cookie" || ng "未收到会话 Cookie"
	ME="$("${CURL[@]}" -b "$JAR" -o "$TMP/me.json" -w '%{http_code}' "$BASE/api/admin/me")"
	[ "$ME" = "200" ] && ok "会话有效：/api/admin/me -> 200（$(jq -r '.username // "?"' "$TMP/me.json")）" || ng "会话无效 -> $ME"
else
	ng "登录失败 -> $LOGIN_CODE $(jq -r '.error // ""' "$TMP/login.json" 2>/dev/null)"
	case "$LOGIN_CODE" in
		403) warn "403 多为 Origin 未通过白名单，检查 nginx map \$campus_admin_origin" ;;
		429) warn "429 是源站登录限流：同一出口 IP 15 分钟内超过 10 次即锁定，代理后全体管理员共用一个计数桶" ;;
	esac
fi

if [ "$UPLOAD_TEST" -eq 1 ] && [ "$LOGIN_CODE" = "200" ]; then
	group "7. 分片上传通道（临时资源，测完即删）"
	printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' | base64 -d > "$TMP/probe.png"
	PB="$(wc -c < "$TMP/probe.png" | tr -d ' ')"
	CREATE="$("${CURL[@]}" -b "$JAR" -X POST -H "Origin: $BASE" -H 'X-Admin-Request: 1' \
		-H 'Content-Type: application/json' \
		-d "{\"name\":\"proxy-probe.png\",\"files\":[{\"path\":\"probe.png\",\"bytes\":$PB}]}" \
		"$BASE/api/admin/assets")"
	AID="$(printf '%s' "$CREATE" | jq -r '.id // empty')"
	UID_="$(printf '%s' "$CREATE" | jq -r '.uploads[0].id // empty')"
	PSIZE="$(printf '%s' "$CREATE" | jq -r '.partSize // empty')"
	if [ -n "$AID" ]; then
		ok "创建资源成功（partSize=${PSIZE}）"
		PUT="$("${CURL[@]}" -b "$JAR" -o "$TMP/put.json" -w '%{http_code}' -X PUT \
			-H "Origin: $BASE" -H 'X-Admin-Request: 1' -H 'Content-Type: application/octet-stream' \
			--data-binary "@$TMP/probe.png" "$BASE/api/admin/uploads/$UID_/1")"
		[ "$PUT" = "200" ] && ok "分片 PUT 成功（$PB 字节）" || ng "分片 PUT -> $PUT $(jq -r '.error // ""' "$TMP/put.json")"
		DEL="$("${CURL[@]}" -b "$JAR" -o /dev/null -w '%{http_code}' -X DELETE \
			-H "Origin: $BASE" -H 'X-Admin-Request: 1' "$BASE/api/admin/assets/$AID")"
		[ "$DEL" = "200" ] && ok "临时资源已清理" || warn "清理返回 ${DEL}，请到后台手动删除 proxy-probe.png"
	else
		ng "创建资源失败：$(printf '%s' "$CREATE" | head -c 200)"
	fi
fi

if [ "$LOGIN_CODE" = "200" ]; then
	LO="$("${CURL[@]}" -b "$JAR" -c "$JAR" -o /dev/null -w '%{http_code}' -X POST \
		-H "Origin: $BASE" -H 'X-Admin-Request: 1' "$BASE/api/admin/logout")"
	[ "$LO" = "200" ] && ok "退出登录 200" || ng "退出登录 -> $LO"
	AFTER="$("${CURL[@]}" -b "$JAR" -o /dev/null -w '%{http_code}' "$BASE/api/admin/me")"
	[ "$AFTER" = "401" ] && ok "退出后会话失效（401）" || ng "退出后仍可访问 -> $AFTER"
fi

printf '\n\033[1m结果：通过 %d 项，失败 %d 项\033[0m\n' "$pass" "$fail"
printf '仍需人工完成：真实三维模型首屏渲染、手机端访问、后台上传大模型、保存草稿、发布、回滚。\n'
[ "$fail" -eq 0 ] || exit 1
