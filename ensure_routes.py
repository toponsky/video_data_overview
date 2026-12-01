#!/usr/bin/env python3
"""确保 server/index.ts 注册了 custom.ts 的自定义路由，且 company.ts 白名单完整。
幂等，可反复运行；建议挂在 systemd ExecStartPre。
"""
import os, re, sys

IDX="/opt/videostats/server/index.ts"
CMP="/opt/videostats/server/company.ts"
changed=False

s=open(IDX,encoding="utf-8").read()
if 'custom.ts' not in s:
    imports=[m for m in re.finditer(r'^import .*?;\s*$', s, re.M)]
    if imports:
        pos=imports[-1].end()
        s=s[:pos]+'\nimport { registerCustom } from "./custom.ts";'+s[pos:]
    else:
        s='import { registerCustom } from "./custom.ts";\n'+s
    changed=True
if 'registerCustom(app)' not in s:
    m=re.search(r'const app = new Hono\([^)]*\);\s*', s)
    if not m:
        print("FAIL: 找不到 app 定义"); sys.exit(1)
    s=s[:m.end()]+'\nregisterCustom(app);\n'+s[m.end():]
    changed=True
if changed:
    open(IDX,"w",encoding="utf-8").write(s)
    print("patched index.ts")

# 2026-12-01：加 video_path —— 条目换版后要能指到新成片，
# 否则 upload_assets.py 会按旧路径把上一版重新覆盖回 /videos/<id>。
want=('const allowed = ["status","published_at","views","likes","shares","comments","note","platforms",'
      '"cost","cover","url","video_path","video_id","completion_rate","avg_view_s","recommends","follows",'
      '"publish_method","variant","versions_json","selection_json","made_by","prod_started_at","prod_span_s"];')
cs=open(CMP,encoding="utf-8").read()
cs2=re.sub(r'const allowed = \[[^\]]*\];', want, cs)
if cs2!=cs:
    open(CMP,"w",encoding="utf-8").write(cs2); print("patched company.ts allowed")

print("ok" if (changed or cs2!=cs) else "already ok")
