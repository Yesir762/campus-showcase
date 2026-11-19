#!/usr/bin/env bash
# =============================================================================
#  清理代理缓存 —— 发布/隐藏/回滚后若需要立即生效，或部署改动了 /models/ 内容
#
#  用法：
#      ./purge-cache.sh              # 清空全部缓存
#      ./purge-cache.sh /models/     # 只清某个前缀（按 URL 关键字筛）
#
#  说明：nginx 会按需重建缓存目录，清理过程不影响正在进行的请求。
# =============================================================================
set -euo pipefail

CACHE_DIR="${CACHE_DIR:-/var/cache/nginx/campus}"
PREFIX="${1:-}"

[ -d "$CACHE_DIR" ] || { echo "缓存目录不存在：$CACHE_DIR"; exit 1; }

if [ -z "$PREFIX" ]; then
	COUNT="$(find "$CACHE_DIR" -type f | wc -l | tr -d ' ')"
	find "$CACHE_DIR" -mindepth 1 -delete
	echo "已清空缓存（$COUNT 个文件）"
else
	# nginx 缓存文件名是 MD5，无法按 URL 反查；这里直接清空，语义更可控
	COUNT="$(find "$CACHE_DIR" -type f | wc -l | tr -d ' ')"
	find "$CACHE_DIR" -mindepth 1 -delete
	echo "前缀 $PREFIX 的请求已失效（全量清空 $COUNT 个文件）"
fi
