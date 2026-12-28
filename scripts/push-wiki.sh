#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WIKI_URL="https://github.com/chiehmin/minptt.wiki.git"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Cloning $WIKI_URL ..."
if ! git clone "$WIKI_URL" "$TMP_DIR/wiki"; then
  echo ""
  echo "❌ 無法 clone minptt.wiki.git（請查看上方 git 錯誤訊息）。"
  echo "若 GitHub 尚未初始化 Wiki，請先開啟 https://github.com/chiehmin/minptt/wiki/_new 隨意點一次 'Save Page' 啟用 Wiki，然後再執行一次 npm run wiki:push。"
  exit 1
fi

if ! compgen -G "$REPO_ROOT/docs/wiki/*.md" > /dev/null; then
  echo "❌ 找不到 $REPO_ROOT/docs/wiki/*.md，已中止同步以免清空 Wiki。"
  exit 1
fi

find "$TMP_DIR/wiki" -maxdepth 1 -name '*.md' -delete
cp "$REPO_ROOT"/docs/wiki/*.md "$TMP_DIR/wiki/"
cd "$TMP_DIR/wiki"
git add -A
if git diff --cached --quiet; then
  echo "✓ Wiki 內容已是最新，無需推送。"
else
  git commit -m "docs: sync MinPtt Wiki pages from docs/wiki"
  git push origin HEAD
  echo "✓ 已成功同步全部 Wiki 頁面至 https://github.com/chiehmin/minptt/wiki"
fi
