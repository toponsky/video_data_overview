#!/usr/bin/env bash
# 每日采集 → 导入 SQLite → 通知 Pi 重新导入
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$ROOT/logs/$(date +%Y-%m-%d).log"
mkdir -p "$ROOT/logs" "$ROOT/data"

echo "===== $(date '+%F %T') start =====" >>"$LOG"
cd "$ROOT" || exit 1

# 顺序执行，不要并发：所有平台共用同一个浏览器会话；自动发现 platforms/<id>/collector.js
for d in platforms/*/; do
  id=$(basename "$d")
  [ "${id#_}" != "$id" ] && continue
  [ -f "$d/collector.js" ] || continue
  echo "--- $id ---" >>"$LOG"
  ego-browser nodejs < "$d/collector.js" >>"$LOG" 2>&1
  echo "$id exit=$?" >>"$LOG"
  sleep $((RANDOM % 20 + 10))
done

# 导入前备份数据库，防止误重建丢数据
mkdir -p "$ROOT/data/backups"
cp "$ROOT/data/videostats.db" "$ROOT/data/backups/db-$(date +%Y%m%d).db" 2>/dev/null || true
ls -1t "$ROOT/data/backups"/db-*.db 2>/dev/null | tail -n +15 | xargs rm -f 2>/dev/null || true

echo "--- import ---" >>"$LOG"
npm run import >>"$LOG" 2>&1

if [ -x "scripts/sync-to-pi.sh" ]; then ./scripts/sync-to-pi.sh >>"$LOG" 2>&1; fi

echo "===== $(date '+%F %T') done =====" >>"$LOG"
find "$ROOT/logs" -name "*.log" -mtime +30 -delete 2>/dev/null
