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
rsync -az --delete \
  --exclude '*.db*' \
  -e "ssh ${SSH_OPTS}" \
  "$ROOT/data/" "${PI_USER}@${PI_HOST}:${PI_DIR}/data/"

echo "→ 在 Pi 上重新导入"
ssh ${SSH_OPTS} "${PI_USER}@${PI_HOST}" "cd ${PI_DIR} && npm run import"

echo "✓ done $(date '+%F %T')"
