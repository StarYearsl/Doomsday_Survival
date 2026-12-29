#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
node scripts/wiki.js
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone --depth=1 "${WIKI_REMOTE:-https://github.com/StarYearsl/Doomsday_Survival.wiki.git}" "$tmp/wiki"
for src in docs/wiki/*.md; do
  name=$(basename "$src")
  sed -E 's/\(([A-Za-z]+)\.md\)/\(\1\)/g' "$src" > "$tmp/wiki/$name"
  git -C "$tmp/wiki" add -- "$name"
done
git -C "$tmp/wiki" diff --cached --quiet && exit 0
git -C "$tmp/wiki" commit -m "同步末日生存手册和更新日志"
git -C "$tmp/wiki" push origin HEAD
