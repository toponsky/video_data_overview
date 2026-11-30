#!/usr/bin/env bash
# 中台防复发守卫：/videos /covers 两条 serveStatic 或 data/assets 丢失时自动补回并重启
set -uo pipefail
cd /opt/videostats || exit 1
mkdir -p logs
LOG=logs/route-guard.log
changed=0
say(){ echo "$(date -Is) $*" >> "$LOG"; }

# 1) assets 空了 → 从最新整包 tar 恢复（默认不动已有文件）
if [ ! -d data/assets/videos ] || [ -z "$(ls -A data/assets/videos 2>/dev/null)" ]; then
  latest=$(ls -1t data/backups/media-*-full.tar.gz 2>/dev/null | head -1)
  if [ -n "${latest:-}" ]; then
    tar xzf "$latest" && say "RESTORED_ASSETS $latest" && changed=1
  else
    say "ASSETS_MISSING 无可用备份"
  fi
fi

# 2) 路由缺失 → 补回
if ! grep -q '"/videos/\*"' server/index.ts || ! grep -q '"/covers/\*"' server/index.ts; then
  cp server/index.ts "server/index.ts.bak-$(date +%Y%m%d-%H%M%S)"
  python3 - <<'PY'
p = "server/index.ts"
s = open(p, encoding="utf-8").read()
anchor = 'app.use("/thumbs/*", serveStatic({ root: "./data" }));'
add = '\napp.use("/videos/*", serveStatic({ root: "./data/assets" }));\napp.use("/covers/*", serveStatic({ root: "./data/assets" }));'
if '"/videos/*"' not in s or '"/covers/*"' not in s:
    if anchor not in s:
        raise SystemExit("ANCHOR_MISSING")
    open(p, "w", encoding="utf-8").write(s.replace(anchor, anchor + add, 1))
    print("PATCHED")
PY
  say "PATCHED_ROUTES rc=$?"
  changed=1
fi

# 3) 有改动就重启
if [ "$changed" = 1 ]; then
  sudo -n systemctl restart videostats && say "RESTARTED" || say "RESTART_FAIL"
  sleep 6
fi

# 4) 健康检查（拿实际存在的第一个成片）
f=$(ls -1 data/assets/videos/*.mp4 2>/dev/null | head -1)
if [ -n "${f:-}" ]; then
  id=$(basename "$f" .mp4)
  code=$(curl -s -o /dev/null -w '%{http_code} %{content_type}' -r 0-1023 "http://127.0.0.1:8790/videos/${id}.mp4")
  say "HEALTH id=${id} ${code}"
  case "$code" in
    200\ video/*|206\ video/*) ;;
    *) say "UNHEALTHY ${code}" ;;
  esac
fi
