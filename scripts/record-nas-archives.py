#!/usr/bin/env python3
"""把 NAS 上已经落地的成片，登记进 Pi 的 video_archives 表（归档时间 = 文件在 NAS 上的 mtime）。

背景
----
`/publish` 的「归档时间」列为空，是因为从来没有程序记录「这个成片什么时候放到 NAS」。
成片现在是通过 SMB 挂在 Mac 的 ~/nas 下，本脚本扫这个目录，把 源文件名 → 归档时间/NAS 路径/大小
写进 Pi 的 `video_archives` 表（`/api/publish` 已经 LEFT JOIN 这张表）。

关于 mtime 的说明
----------------
实测 NAS 上文件的 mtime 集中在每天 04:02–04:06，正好是 04:00 发布流水线把成片拷进 NAS 的时刻，
比 publish_events 的 started_at（04:05–04:12）早几分钟。所以 mtime 可以当归档时间用；
如果哪天改成 rsync -a 直接拷贝（会保留源文件 mtime），这里就会变成成片生成时间，需要改成
「拷贝后 touch」或写入自己的时间戳。

用法
----
    python3 scripts/record-nas-archives.py           # 只补缺的
    python3 scripts/record-nas-archives.py --force   # 覆盖已有记录
    python3 scripts/record-nas-archives.py --dry-run # 只打印，不写
"""
import json
import os
import subprocess
import sys
import time

NAS_ROOT = os.path.expanduser("~/nas/孩子们的表演/2026/ai_cartoon")
PI = os.environ.get("PI_HOST", "pi5@192.168.178.132")
PI_DIR = os.environ.get("PI_DIR", "/opt/videostats")
EXTS = (".mp4", ".mov", ".m4v", ".mkv")

FORCE = "--force" in sys.argv
DRY = "--dry-run" in sys.argv


def scan() -> list[dict]:
    rows = []
    if not os.path.isdir(NAS_ROOT):
        sys.exit(f"NAS 目录不存在：{NAS_ROOT}（SMB 挂载掉了吗？）")
    for dirpath, _dirs, files in os.walk(NAS_ROOT):
        for name in files:
            if not name.lower().endswith(EXTS):
                continue
            full = os.path.join(dirpath, name)
            try:
                st = os.stat(full)
            except OSError:
                continue
            rows.append({
                "source_file": name,
                "archived_at": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(st.st_mtime)),
                "nas_path": full.replace(os.path.expanduser("~/nas"), ""),
                "bytes": st.st_size,
            })
    return rows


def main() -> int:
    rows = scan()
    print(f"NAS 扫到 {len(rows)} 个视频文件")
    for r in rows:
        print("  ", r["archived_at"], r["source_file"])
    if not rows:
        return 1
    if DRY:
        print(json.dumps(rows[:3], ensure_ascii=False, indent=2))
        return 0

    tmp_local = "/tmp/nas-archives.json"
    with open(tmp_local, "w", encoding="utf-8") as fh:
        json.dump(rows, fh, ensure_ascii=False)
    tmp_remote = "/tmp/nas-archives.json"
    scp = subprocess.run(
        ["scp", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", tmp_local, f"{PI}:{tmp_remote}"],
        capture_output=True, text=True,
    )
    if scp.returncode != 0:
        print("scp 失败:", scp.stderr.strip()[:300], file=sys.stderr)
        return 1
    cmd = f"cd {PI_DIR} && python3 scripts/apply-nas-archives.py {tmp_remote}" + (" --force" if FORCE else "")
    run = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", PI, cmd],
        capture_output=True, text=True,
    )
    if run.returncode != 0:
        print("远端写入失败:", (run.stderr or run.stdout).strip()[:400], file=sys.stderr)
        return 1
    print("已写入 Pi:", run.stdout.strip())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
