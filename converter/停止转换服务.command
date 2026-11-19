#!/bin/zsh
cd -- "${0:A:h}" || exit 1
node start-local.mjs --stop
