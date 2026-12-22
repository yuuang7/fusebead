#!/usr/bin/env bash
# 上传 memes 并尝试将超时设为 300s、内存 512MB（需已安装并登录 @cloudbase/cli）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ENV_ID="$(node -e "console.log(require('./cloudbaserc.json').envId)")"
echo "envId=$ENV_ID"
echo "1/2 部署 memes 代码…"
npx --yes @cloudbase/cli@latest functions:deploy memes \
  --dir functions/memes \
  -e "$ENV_ID" \
  --force
echo "2/2 更新超时与内存（若 CLI 不支持此命令，请改控制台）…"
npx --yes @cloudbase/cli@latest functions:config:update memes \
  -e "$ENV_ID" \
  --timeout 300 \
  --memory 512 || true
echo "完成。请在云开发控制台确认 memes 超时=300s、内存=512MB。"
