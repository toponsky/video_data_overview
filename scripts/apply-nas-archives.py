#!/usr/bin/env python3
"""Pi 侧：把 NAS 扫描结果写进 video_archives（由 scripts/record-nas-archives.py 调用）。

用法：python3 scripts/apply-nas-archives.py /tmp/nas-archives.json [--force]
JSON 为 [{source_file, archived_at, nas_path, bytes}, ...]
"""
import datetime
import json
import sqlite3
import sys


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: apply-nas-archives.py <rows.json> [--force]", file=sys.stderr)
        return 2
    path = sys.argv[1]
    force = "--force" in sys.argv[2:]
    rows = json.load(open(path, encoding="utf-8"))
    now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")

    con = sqlite3.connect("data/videostats.db", timeout=15)
    con.execute("""CREATE TABLE IF NOT EXISTS video_archives (
      source_file TEXT PRIMARY KEY, archived_at TEXT, nas_path TEXT, bytes INTEGER, updated_at TEXT)""")

    added = updated = skipped = 0
    for r in rows:
        name = r.get("source_file")
        if not name:
            continue
        exists = con.execute(
            "SELECT 1 FROM video_archives WHERE source_file=?", (name,)
        ).fetchone() is not None
        if exists and not force:
            skipped += 1
            continue
        con.execute(
            "INSERT INTO video_archives (source_file,archived_at,nas_path,bytes,updated_at) VALUES (?,?,?,?,?) "
            "ON CONFLICT(source_file) DO UPDATE SET archived_at=excluded.archived_at, "
            "nas_path=excluded.nas_path, bytes=excluded.bytes, updated_at=excluded.updated_at",
            (name, r.get("archived_at"), r.get("nas_path"), r.get("bytes"), now),
        )
        if exists:
            updated += 1
        else:
            added += 1
    con.commit()
    total = con.execute("SELECT count(*) FROM video_archives").fetchone()[0]
    print(json.dumps({"added": added, "updated": updated, "skipped": skipped, "total": total}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
