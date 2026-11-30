#!/usr/bin/env python3
"""多平台热榜扫描：4 关键词 × 3 平台 -> 按「赞粉比」取 Top10 -> 写入 videostats.db

在 Pi 上跑：  python3 scripts/pulse-scan.py
依赖：python3（标准库）、环境变量 TIKHUB_TOKEN
"""
import json, os, sqlite3, ssl, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except Exception:
    CTX = ssl.create_default_context()

BASE = "https://api.tikhub.io"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
DB = os.environ.get("PULSE_DB", "/opt/videostats/data/videostats.db")
TZ = ZoneInfo("Europe/Dublin")
TOP_STORE = int(os.environ.get("PULSE_STORE", "20"))  # 每格入库前 N 条（页面只展示前 5，分析用全量）
BUDGET = int(os.environ.get("PULSE_BUDGET", "20"))   # 单次扫描最多调几次 API（硬上限）
FANS_LIVE = os.environ.get("PULSE_FANS", "0") == "1"   # 默认不联网补粉丝，只读缓存
CALLS = {"n": 0}
FAN_TTL_DAYS = 7
MIN_FANS = 1000          # 低于这个粉丝数，赞粉比噪声太大
MAX_PER_AUTHOR = 2       # 同一作者最多占几席

KEYWORDS_ALL = [
    ("搞笑", "funny"),
    ("娱乐", "entertainment"),
    ("剧情", "drama skit"),
    ("流行歌曲", "pop song"),
    ("时事热点", "news"),
]
_only = os.environ.get("PULSE_KEYWORDS", "").strip()
# PULSE_ROTATE=N：每天只跑 4/N 个关键词（按日序轮换），用来把调用量再压下去
ROTATE = int(os.environ.get("PULSE_ROTATE", "0"))
if _only:
    KEYWORDS = [k for k in KEYWORDS_ALL if k[0] in [x.strip() for x in _only.split(",")]]
elif ROTATE > 1:
    from datetime import date as _d
    slot = _d.today().toordinal() % ROTATE
    KEYWORDS = KEYWORDS_ALL[slot::ROTATE]
else:
    KEYWORDS = list(KEYWORDS_ALL)

LAST: dict = {"error": None}

TOKEN = os.environ["TIKHUB_TOKEN"].strip()
if not TOKEN.lower().startswith("bearer "):
    TOKEN = "Bearer " + TOKEN


def call(method, path, body=None, params=None, retries=3):
    if CALLS["n"] >= BUDGET:
        LAST["error"] = "budget exhausted (%d calls)" % BUDGET
        return {"_error": LAST["error"]}
    """失败时返回 {"_error": "..."}，并把 HTTP 码带出来（402=余额不足）"""
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    data = json.dumps(body).encode() if body is not None else None
    last = None
    for i in range(retries):
        CALLS["n"] += 1
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": TOKEN, "Accept": "application/json", "User-Agent": UA,
            "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=45, context=CTX) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            body_txt = e.read().decode()[:300]
            last = "HTTP %s %s" % (e.code, body_txt)
            if e.code in (401, 402, 403):
                LAST["error"] = last
                return {"_error": last, "_code": e.code}
            if e.code == 429:
                time.sleep(4); continue
            break
        except Exception as e:
            last = str(e); time.sleep(2)
    LAST["error"] = last or "unknown error"
    return {"_error": last}


# ---------------- 抖音 ----------------
def douyin(kw, pages=1):
    out, cursor, sid = [], "0", ""
    for _ in range(pages):
        d = call("POST", "/api/v1/douyin/search/fetch_video_search_v1", {
            "keyword": kw, "cursor": cursor, "sort_type": "0", "publish_time": "0",
            "filter_duration": "0", "content_type": "1", "search_id": sid})
        if d.get("code") != 200:
            break
        data = d["data"]
        for cell in data.get("data") or []:
            aw = cell.get("aweme_info")
            if not aw:
                continue
            a, s, v = aw.get("author") or {}, aw.get("statistics") or {}, aw.get("video") or {}
            out.append({
                "platform": "douyin", "video_id": aw["aweme_id"],
                "title": (aw.get("desc") or "").strip()[:120],
                "author": a.get("nickname"), "fans": a.get("follower_count") or 0,
                "likes": s.get("digg_count") or 0, "comments": s.get("comment_count") or 0,
                "collects": s.get("collect_count") or 0, "shares": s.get("share_count") or 0,
                "plays": s.get("play_count") or 0,
                "duration_s": round((v.get("duration") or 0) / 1000.0, 1),
                "url": "https://www.douyin.com/video/%s" % aw["aweme_id"],
                "cover": ((v.get("cover") or {}).get("url_list") or [""])[0],
                "published_at": datetime.fromtimestamp(aw.get("create_time") or 0, TZ).isoformat(),
            })
        cursor = str(data.get("cursor") or "")
        sid = ((data.get("extra") or {}).get("logid") or "")
        if not data.get("has_more") or not cursor:
            break
        time.sleep(1.2)
    return out


# ---------------- TikTok ----------------
def tiktok(kw, pages=1):
    out, offset, sid = [], 0, ""
    for _ in range(pages):
        d = call("GET", "/api/v1/tiktok/app/v3/fetch_video_search_result",
                 params={"keyword": kw, "count": 20, "offset": offset, "search_id": sid})
        if d.get("code") != 200:
            break
        data = d["data"]
        for cell in data.get("search_item_list") or []:
            aw = cell.get("aweme_info")
            if not aw:
                continue
            a, s, v = aw.get("author") or {}, aw.get("statistics") or {}, aw.get("video") or {}
            uid = a.get("unique_id") or ""
            out.append({
                "platform": "tiktok", "video_id": aw.get("aweme_id"),
                "title": (aw.get("desc") or "").strip()[:120],
                "author": a.get("nickname") or uid, "fans": a.get("follower_count") or 0,
                "likes": s.get("digg_count") or 0, "comments": s.get("comment_count") or 0,
                "collects": s.get("collect_count") or 0, "shares": s.get("share_count") or 0,
                "plays": s.get("play_count") or 0,
                "duration_s": round((v.get("duration") or 0) / 1000.0, 1),
                "url": "https://www.tiktok.com/@%s/video/%s" % (uid, aw.get("aweme_id")),
                "cover": ((v.get("cover") or {}).get("url_list") or [""])[0],
                "published_at": datetime.fromtimestamp(aw.get("create_time") or 0, TZ).isoformat(),
            })
        offset = data.get("cursor") or (offset + 20)
        sid = ((data.get("log_pb") or {}).get("impr_id") or "")
        if not data.get("has_more"):
            break
        time.sleep(1.2)
    return out


# ---------------- 小红书 ----------------
def xhs(kw, pages=1):
    out, sid, srid = [], "", ""
    for page in range(1, pages + 1):
        d = call("GET", "/api/v1/xiaohongshu/app_v2/search_notes",
                 params={"keyword": kw, "page": page, "search_id": sid, "search_session_id": srid})
        if d.get("code") != 200:
            break
        data = d["data"]["data"]
        sid, srid = data.get("search_id") or "", data.get("search_session_id") or ""
        for cell in data.get("items") or []:
            n = cell.get("note") or cell
            u = n.get("user") or {}
            out.append({
                "platform": "xhs", "video_id": n.get("id"),
                "title": (n.get("title") or n.get("desc") or "").strip()[:120],
                "author": u.get("nickname"), "fans": None,
                "likes": int(n.get("liked_count") or 0), "comments": int(n.get("comments_count") or 0),
                "collects": int(n.get("collected_count") or 0), "shares": int(n.get("shared_count") or 0),
                "plays": 0, "duration_s": _dur(n.get("video_duration")),
                "url": ("https://www.xiaohongshu.com/explore/%s?xsec_token=%s&xsec_source=pc_search"
                        % (n.get("id"), urllib.parse.quote(n.get("xsec_token") or "", safe=""))
                        if n.get("xsec_token") else
                        "https://www.xiaohongshu.com/explore/%s" % n.get("id")),
                "cover": (n.get("cover") or {}).get("url") if isinstance(n.get("cover"), dict) else None,
                "published_at": datetime.fromtimestamp((n.get("timestamp") or 0) / 1000.0, TZ).isoformat()
                if n.get("timestamp") else None,
                "_user_id": u.get("userid"),
            })
        time.sleep(1.2)
    return out


def _dur(v):
    """小红书 video_duration 是 '0:05' 这种 mm:ss；图文为 None"""
    if v is None:
        return 0.0
    t = str(v).strip()
    if ":" in t:
        parts = t.split(":")
        try:
            sec = 0.0
            for p in parts:
                sec = sec * 60 + float(p)
            return round(sec, 1)
        except ValueError:
            return 0.0
    return round(_num(t) / (1000.0 if _num(t) > 600 else 1.0), 1)


def _num(v):
    try:
        if isinstance(v, (int, float)):
            return float(v)
        t = "".join(c for c in str(v) if c.isdigit() or c == ".")
        return float(t) if t else 0.0
    except Exception:
        return 0.0


def xhs_fans(user_ids, conn=None, today=None):
    """补粉丝数：先查本地缓存（7 天有效），只对没缓存的调接口"""
    out = {}
    todo = []
    for uid in dict.fromkeys(u for u in user_ids if u):
        row = None
        if conn is not None:
            row = conn.execute(
                "SELECT fans, fetched_on FROM pulse_authors WHERE platform='xhs' AND user_id=?",
                (uid,)).fetchone()
        if row and row[0] is not None:
            out[uid] = int(row[0])
            if today and (datetime.strptime(today, "%Y-%m-%d") -
                          datetime.strptime(row[1], "%Y-%m-%d")).days <= FAN_TTL_DAYS:
                continue
        todo.append(uid)
    if not FANS_LIVE:
        todo = []
    for uid in todo:
        if CALLS["n"] >= BUDGET:
            break
        d = call("GET", "/api/v1/xiaohongshu/app_v2/get_user_info", params={"user_id": uid})
        if d.get("code") != 200:
            out[uid] = None; continue
        data = d.get("data") or {}
        inner = data.get("data") or {}
        fans = inner.get("fans")
        val = int(fans) if isinstance(fans, (int, float)) else None
        out[uid] = val
        if conn is not None and val is not None:
            conn.execute("INSERT OR REPLACE INTO pulse_authors(platform,user_id,fans,fetched_on) "
                         "VALUES('xhs',?,?,?)", (uid, val, today))
        time.sleep(1.1)
    return out


def rank_and_pick(rows):
    for r in rows:
        f = r.get("fans") or 0
        r["like_fan_ratio"] = round(r["likes"] / f, 2) if f and r["likes"] else None
    # 粉丝已知：按 MIN_FANS + 赞粉比筛；粉丝未知（小红书未联网补查）：保留，按点赞排序垫底
    rows = [r for r in rows
            if (r["fans"] is None and r["likes"] > 0)
            or ((r.get("fans") or 0) >= MIN_FANS and r["like_fan_ratio"])]
    rows.sort(key=lambda r: (r["like_fan_ratio"] is not None, r["like_fan_ratio"] or 0, r["likes"]),
              reverse=True)
    picked, per_author, seen = [], {}, set()
    for r in rows:
        if r["video_id"] in seen:
            continue
        a = r.get("author") or ""
        if per_author.get(a, 0) >= MAX_PER_AUTHOR:
            continue
        per_author[a] = per_author.get(a, 0) + 1
        seen.add(r["video_id"])
        picked.append(r)
        if len(picked) >= TOP_STORE:
            break
    return picked


def main():
    now = datetime.now(TZ)
    day = now.strftime("%Y-%m-%d")
    scanned_at = now.isoformat(timespec="seconds")
    print("扫描 %s（%s）" % (day, scanned_at), flush=True)

    conn = sqlite3.connect(DB)
    total = 0
    report = []
    for kw, kw_en in KEYWORDS:
        for plat, fn, k in (("douyin", douyin, kw), ("tiktok", tiktok, kw_en), ("xhs", xhs, kw)):
            LAST["error"] = None
            rows = fn(k)
            if len(rows) == 0:                      # 只有彻底空结果才重试，避免多花调用
                print("  %-6s %-6s 空结果，重试一次" % (kw, plat), flush=True)
                time.sleep(2)
                rows += fn(k)
            if plat == "xhs":
                # 先按点赞粗排，取前 20 个作者补粉丝
                rows.sort(key=lambda r: r["likes"], reverse=True)
                ids = []
                for r in rows[:max(TOP_STORE + 2, 10)]:
                    if r.get("_user_id") and r["_user_id"] not in ids:
                        ids.append(r["_user_id"])
                fans = xhs_fans(ids, conn=conn, today=day)
                for r in rows:
                    r["fans"] = fans.get(r.get("_user_id"))
            err = LAST["error"]
            rows = [r for r in rows if "_error" not in r]
            picked = rank_and_pick(rows)
            report.append({"keyword": kw, "platform": plat, "fetched": len(rows),
                           "picked": len(picked),
                           "error": err if picked == 0 else None,   # 有结果就不算失败
                           "warn": err if picked else None})
            print("  %-6s %-6s 抓 %3d，入榜 %2d" % (kw, plat, len(rows), len(picked)), flush=True)
            # 同一天重复跑：先清掉这一格，避免多次扫描叠加
            # 注意：抓取失败（picked=0）时不要删，否则会把上一次的好数据清空
            if picked:
                conn.execute("DELETE FROM pulse_items WHERE snapshot_date=? AND keyword=? AND platform=?",
                             (day, kw, plat))
            else:
                print("  %-6s %-6s 无结果，保留上次数据%s" % (kw, plat, "（%s）" % err if err else ""), flush=True)
            for i, r in enumerate(picked, 1):
                conn.execute(
                    """INSERT OR REPLACE INTO pulse_items
                       (snapshot_date, scanned_at, keyword, platform, rank, video_id, title, author,
                        fans, likes, comments, collects, shares, plays, duration_s, like_fan_ratio,
                        url, cover, published_at, raw)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (day, scanned_at, kw, plat, i, r["video_id"], r["title"], r["author"],
                     r["fans"], r["likes"], r["comments"], r["collects"], r["shares"], r["plays"],
                     r["duration_s"], r["like_fan_ratio"], r["url"], r.get("cover"),
                     r.get("published_at"), json.dumps({k: v for k, v in r.items() if not k.startswith("_")},
                                                       ensure_ascii=False)))
                total += 1
            conn.commit()
    conn.execute("INSERT INTO meta(key,value) VALUES('pulse_last_scan',?) "
                 "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (scanned_at,))
    conn.execute("INSERT INTO meta(key,value) VALUES('pulse_last_report',?) "
                 "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (json.dumps({"date": day, "scanned_at": scanned_at, "cells": report,
                              "failed": [c for c in report if c["error"] or c["picked"] == 0],
                              "api_calls": CALLS["n"], "budget": BUDGET},
                             ensure_ascii=False),))
    conn.commit()
    conn.close()
    print("完成：%d 条写入 %s（API 调用 %d/%d 次）" % (total, DB, CALLS["n"], BUDGET), flush=True)


if __name__ == "__main__":
    main()
