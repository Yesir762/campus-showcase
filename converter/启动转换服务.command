#!/bin/zsh
cd -- "${0:A:h}" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo '未找到 Node.js，请先安装 Node.js 22 或更高版本。'
  read '?按回车关闭…'
  exit 1
fi
node start-local.mjs
result=$?
if (( result != 0 )); then
  read '?启动失败，按回车关闭…'
fi
exit $result
