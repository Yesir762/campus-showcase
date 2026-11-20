#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 1 ] || [[ "$1" != /* ]]; then
  echo 'Usage: bash ops/aliyun/package.sh /absolute/path/campus-source.tar.gz' >&2
  exit 2
fi
umask 077
archive=$1
cd "$(dirname "$0")/../.."
if [ -e "$archive" ]; then
  echo "Archive already exists: $archive" >&2
  exit 2
fi
export COPYFILE_DISABLE=1
export COPY_EXTENDED_ATTRIBUTES_DISABLE=1
tar --exclude='.DS_Store' -czf "$archive" \
  .npmrc .openai/hosting.json app build components components.json config db drizzle hooks lib \
  cloudflare-env.d.ts instrumentation.ts next.config.ts package.json package-lock.json \
  postcss.config.mjs public scripts tsconfig.json vendor vite.config.ts ops/aliyun
