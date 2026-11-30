#!/usr/bin/env bash
# 把采集结果推到 Pi，并在 Pi 上重新导入 SQLite
#
# 注意：绝不能把本地 .db 传过去 —— Pi 上的服务正开着那个文件，
#      覆盖会让 SQLite 报 "database disk image is malformed"。
#      只传 JSON，DB 由 Pi 自己从 JSON 重建。
set -euo pipefail

PI_HOST="${PI_HOST:-192.168.178.132}"
PI_USER="${PI_USER:-pi5}"
PI_DIR="${PI_DIR:-/opt/videostats}"
SSH_OPTS="-o IPQoS=none -o ConnectTimeout=5 -o BatchMode=yes"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "→ 同步 JSON 到 ${PI_USER}@${PI_HOST}:${PI_DIR}/data/"
# --exclude assets/backups/snapshots：这三块只在 Pi 上生成（公司成片、DB 备份、发布截图），
# 本地 data/ 里没有同名目录，不加排除就会被 --delete 整棵删掉（2026-11-27/28 两次丢过 assets 与 DB 备份）
rsync -az --delete \
  --exclude '*.db*' \
  --exclude 'assets/' \
  --exclude 'backups/' \
  --exclude 'snapshots/' \
  -e "ssh ${SSH_OPTS}" \
  "$ROOT/data/" "${PI_USER}@${PI_HOST}:${PI_DIR}/data/"

echo "→ 备份 Pi 数据库（backup-before-import）"
ssh ${SSH_OPTS} "${PI_USER}@${PI_HOST}" "cd ${PI_DIR} && mkdir -p data/backups && cp data/videostats.db data/backups/db-\$(date +%Y%m%d-%H%M%S).db 2>/dev/null; ls -1t data/backups/db-*.db 2>/dev/null | tail -n +8 | xargs rm -f 2>/dev/null; true"

# 2026-11-30：这里曾经 rsync 本地 server/ 到 Pi，把 deploy_pi.sh 部署上去的
# index.ts / company.ts 覆盖回旧版本（registerCustom 丢失，custom 路由整片掉线），
# 是「路由反复丢失」的真实原因。现在规定：
#   代码（server/、app/、scripts/）= 唯一真相 GitHub toponsky/video_data_overview，
#   只能走 ~/.agents/skills/videostats-deploy/scripts/deploy_pi.sh 部署。
#   本脚本只负责 data/ 数据落地 + 在 Pi 上执行导入。
# 需要新的导入逻辑时：在 ~/video_data_overview 改 server/import*.ts，然后 deploy。

echo "→ 在 Pi 上重新导入"
# 采集范围跟着本地走：只导入本轮采过的平台，避免 Pi 上把旧数据重写成当天快照
# RUN_AT 跟着本地这一轮走：Pi 上记的是「数据什么时候采的」，不是「什么时候推过去的」
RUN_AT="$(sqlite3 "$ROOT/data/videostats.db" "SELECT value FROM meta WHERE key='last_run_at'" 2>/dev/null || true)"
ssh ${SSH_OPTS} "${PI_USER}@${PI_HOST}" "cd ${PI_DIR} && RUN_AT='${RUN_AT}' VIDEOSTATS_PLATFORMS='${VIDEOSTATS_PLATFORMS:-all}' npm run import && npm run import:publish"

if [ -f "$ROOT/data/xhs_detail.json" ]; then
  ssh ${SSH_OPTS} "${PI_USER}@${PI_HOST}" "cd ${PI_DIR} && npx tsx scripts/import-xhs-detail.mjs data/xhs_detail.json" || echo "（小红书详细数据导入跳过）"
fi

echo "✓ done $(date '+%F %T')"
