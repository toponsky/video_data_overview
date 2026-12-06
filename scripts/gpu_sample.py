#!/usr/bin/env python3
"""每分钟把算力面（192.168.178.104 的 RTX 5090）的 GPU 利用率写进中台。

为什么走 ssh：ComfyUI 的 /system_stats 只有显存、没有计算利用率；nvidia-smi 只在本机有。
Pi 的公钥已加进 Windows 的 administrators_authorized_keys，免密；IPQoS none 是为了绕开
内网丢 DSCP CS1 包导致「认证成功后挂住」的老问题（见 infra/ARCHITECTURE.md §4）。

装法（Pi 上）：
  crontab -l | grep -q gpu_sample.py || (crontab -l; echo \
    '* * * * * flock -n /tmp/gpu_sample.lock /usr/bin/python3 /opt/videostats/scripts/gpu_sample.py >> /home/pi5/gpu_sample.log 2>&1') | crontab -

手动跑一次：/usr/bin/python3 /opt/videostats/scripts/gpu_sample.py
"""
import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

HOST = "liuyi@192.168.178.104"
# 直连应用端口 8790，不走 Caddy 的 8080：
# Caddy 站点地址绑的是 192.168.178.132:8080，本机用 127.0.0.1:8080 访问时 Host 不匹配，
# 会得到一个 200 空响应（POST 像成功、其实没落库）。8790 是 systemd 里 PORT 的值。
API = os.environ.get("GPU_API", "http://127.0.0.1:8790/api/gpu/sample")
LOG = "/home/pi5/gpu_sample.log"
TZ = ZoneInfo("Europe/Dublin")
QUERY = (
    "nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total "
    "--format=csv,noheader,nounits"
)


def rotate_log() -> None:
    """日志超过 2 MB 就只留最后 512 KB，别让 SD 卡被一行一分钟撑爆。"""
    try:
        if os.path.getsize(LOG) > 2 * 1024 * 1024:
            with open(LOG, "rb") as f:
                f.seek(-512 * 1024, os.SEEK_END)
                tail = f.read()
            with open(LOG, "wb") as f:
                f.write(tail)
    except OSError:
        pass


def main() -> int:
    rotate_log()
    now = datetime.now(TZ)
    ts = now.isoformat(timespec="seconds")
    day = now.date().isoformat()
    try:
        r = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", "-o", "IPQoS=none",
             "-o", "ConnectTimeout=6", "-o", "ServerAliveInterval=4",
             "-o", "ServerAliveCountMax=2", HOST, QUERY],
            capture_output=True, text=True, timeout=15,
        )
    except subprocess.TimeoutExpired:
        print(ts, "ssh timeout", file=sys.stderr)
        return 1
    if r.returncode != 0:
        print(ts, "ssh failed:", (r.stderr or "").strip()[:200], file=sys.stderr)
        return 1

    items = []
    for line in r.stdout.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 4:
            continue
        try:
            items.append({
                "gpu": parts[0],
                "util_pct": float(parts[1]),
                "mem_used_mb": int(float(parts[2])),
                "mem_total_mb": int(float(parts[3])),
            })
        except ValueError:
            continue
    if not items:
        print(ts, "nvidia-smi 输出无法解析:", (r.stdout or "").strip()[:200], file=sys.stderr)
        return 1

    payload = json.dumps({"ts": ts, "day": day, "items": items}).encode()
    req = urllib.request.Request(API, data=payload,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            body = resp.read().decode()
    except Exception as e:  # noqa: BLE001 — 中台没起来/重启中等，下一分钟再来
        print(ts, "POST 中台失败:", e, file=sys.stderr)
        return 1
    if not body.strip().startswith("{"):
        # 2026-12-06 踩过：打 127.0.0.1:8080 时 Caddy 按站点 Host 匹配不上，回 200 空体
        print(ts, "中台返回异常（疑似没落到 API）:", body[:80], file=sys.stderr)
        return 1
    print(ts, day, body[:120])
    return 0


if __name__ == "__main__":
    sys.exit(main())
