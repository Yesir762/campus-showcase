#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
node -e 'if (process.versions.node.split(".")[0] !== "24") throw Error("Node.js 24 LTS is required")'

# Build from a deployment staging tree, with the indexed originals intact.
node scripts/admin/index-bundled-resources.mjs
CAMPUS_ALIYUN=1 NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next build --webpack
mkdir -p .next/standalone/.next .next/standalone/public
cp -R .next/static .next/standalone/.next/
for path in public/*; do
  [ "$path" = public/models ] || cp -R "$path" .next/standalone/public/
done
