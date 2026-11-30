#!/usr/bin/env bash
# 手动备份看板数据库（保留最近 14 份）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/data/backups"
cp "$ROOT/data/videostats.db" "$ROOT/data/backups/db-$(date +%Y%m%d-%H%M).db"
ls -1t "$ROOT/data/backups"/db-*.db | tail -n +15 | xargs rm -f 2>/dev/null || true
echo "backup ok → data/backups/"
