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

# ---- 周更格子（2026-12-01 新增）----
# 漫剧线只发小红书，所以这格只做小红书 + B 站；红果没有可用 API（tikhub 1086 个端点里没有），
# 不伪造数据，等有数据源再接。
# 2026-12-07 Owner 批 #PULSE-XHS-1：把 剧情/娱乐/搞笑/时事热点 也加进周更，
# 让小红书不再只有漫剧一格。红果是固定榜单（不按关键词搜），只给漫剧用，避免同一份榜挂到 5 个词下。
WEEKLY_KEYWORDS = ["AI漫剧", "剧情", "娱乐", "搞笑", "时事热点"]
WEEKLY_HONGGUO_KEYWORDS = {"AI漫剧"}
WEEKLY_EVERY_DAYS = int(os.environ.get("PULSE_WEEKLY_DAYS", "7"))  # 距上次周更满 N 天就跑
FORCE_WEEKLY = os.environ.get("PULSE_FORCE_WEEKLY", "0") == "1"      # 运维口子：强制立刻跑一次周更
ONLY_WEEKLY = os.environ.get("PULSE_ONLY_WEEKLY", "0") == "1"        # 运维口子：只跑周更格，省掉日常两平台的调用
RN_KEY = (os.environ.get("RN_KEY") or "").strip()
RN_BUDGET = int(os.environ.get("PULSE_RN_BUDGET", "15"))        # rnote 调用硬上限（$0.02/次；5 词 × 2 页 + 重试余量）
RCALLS = {"n": 0, "usd": 0.0}
# 实测计价（rnote.dev）：蒲公英 $0.02/次、爬虫族 $0.01/次；5xx billed=false 不计费
RN_PRICE = (("/api/v2/pgy", 0.02), ("/api/v2/crawler", 0.01), ("/api/v1/crawler", 0.01))
COST_API = os.environ.get("VSI_COST_API", "http://192.168.178.132:8080/api/cost")
RN_USD_CNY = float(os.environ.get("RNOTE_USD_CNY", "7.2"))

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


def rn_call(path, body):
    """rnote.dev 蒲公英接口。5xx 不计费，退避重试；单独记预算，不占 tikhub 的额度。"""
    if not RN_KEY:
        LAST["error"] = "no RN_KEY"
        return {"_error": "no RN_KEY"}
    if RCALLS["n"] >= RN_BUDGET:
        LAST["error"] = "rn budget exhausted"
        return {"_error": "rn budget exhausted"}
    data = json.dumps(body).encode()
    last = None
    for i in range(5):
        RCALLS["n"] += 1
        req = urllib.request.Request("https://rnote.dev" + path, data=data, method="POST", headers={
            "X-API-Key": RN_KEY, "Content-Type": "application/json",
            "Accept": "application/json", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=60, context=CTX) as r:
                d = json.loads(r.read().decode())
            if d.get("billed"):
                RCALLS["usd"] += next((pr for pref, pr in RN_PRICE if path.startswith(pref)), 0.0)
            return d
        except urllib.error.HTTPError as e:
            last = "HTTP %d" % e.code
            if e.code in (502, 503, 504):
                time.sleep(4 + i)
                continue
            return {"_error": last}
        except Exception as e:
            last = str(e)
            time.sleep(3)
    return {"_error": last or "retry"}


def log_rn_cost():
    """把本次 rnote 消耗记进中台成本台账（category=rnote，measured，×7.2）。失败只告警。"""
    usd = RCALLS["usd"]
    if usd <= 0:
        return
    now = datetime.now(TZ)
    body = {"ts": now.isoformat(), "day": now.date().isoformat(), "category": "rnote",
            "item": f"rnote · {now.date().isoformat()} pulse 周更 {WEEKLY_KEYWORDS[0]}",
            "amount_cny": round(usd * RN_USD_CNY, 3),
            "detail": f"{RCALLS['n']} 次尝试，${usd:.2f} × {RN_USD_CNY:g}", "source": "measured"}
    req = urllib.request.Request(COST_API, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=6).read()
        print("rnote 成本已记账 ¥%.2f" % (usd * RN_USD_CNY), flush=True)
    except Exception as e:
        print("⚠️ rnote 成本未记账：%s" % e, flush=True)


def xhs_rnote(kw, pages=2):
    """小红书漫剧：走蒲公英内容广场，**带 readNum 真实阅读数**（tikhub 那路只有赞藏）。"""
    out = []
    for page in range(1, pages + 1):
        d = rn_call("/api/v2/pgy/content/square",
                    {"biz_type": 1, "page_num": page, "page_size": 34,
                     "search_word": kw, "date_range": 7})
        if d.get("_error"):
            LAST["error"] = d["_error"]
            break
        nl = (((d.get("data") or {}).get("data") or {}).get("noteList")) or []
        if not nl:
            break
        for it in nl:
            n, u = it.get("noteInfo") or {}, it.get("userInfo") or {}
            # 小红书这格的噪声几乎全是短广告/切片（剪刘海 15s、美瞳 25s、花絮 11s）。
            # 漫剧本身是 3–5 分钟的长内容，用「≥40 秒」一刀切，比 isAdNote 可靠
            # （实测真爆款「在大宋开自助餐」isAdNote=1，广告反而是 0）。
            if float(n.get("videoDuration") or 0) < 40:
                continue
            out.append({
                "platform": "xhs", "video_id": n.get("noteId"),
                "title": (n.get("title") or "").strip()[:120],
                "author": u.get("nickName"),
                "fans": int(u.get("fansNum") or 0) or None,
                "likes": int(n.get("likeNum") or 0),
                "comments": int(n.get("cmtNum") or 0),
                "collects": int(n.get("favNum") or 0),
                "shares": 0,
                "plays": int(n.get("readNum") or 0),
                "duration_s": float(n.get("videoDuration") or 0),
                "url": n.get("noteLink"),
                "cover": None,
                "published_at": n.get("notePublishTime"),
            })
        time.sleep(0.5)
    return out


def _bili_sec(t):
    try:
        sec = 0
        for p in str(t).split(":"):
            sec = sec * 60 + int(p)
        return float(sec)
    except Exception:
        return 0.0


def bilibili(kw):
    """B 站漫剧：tikhub 综合搜索按播放排序。B 站主流是「一口气看完」合集，时长会很长。"""
    out = []
    d = call("GET", "/api/v1/bilibili/web/fetch_general_search",
             params={"keyword": kw, "order": "1", "page": 1, "page_size": 20})
    if d.get("_error"):
        LAST["error"] = d["_error"]
        return out
    res = (((d.get("data") or {}).get("data") or {}).get("result")) or []
    for v in res:
        if v.get("type") != "video":
            continue
        out.append({
            "platform": "bilibili", "video_id": v.get("bvid"),
            "title": (v.get("title") or "").strip()[:120],
            "author": v.get("author"), "fans": None,
            "likes": int(v.get("like") or 0),
            "comments": int(v.get("review") or 0),
            "collects": int(v.get("favorites") or 0),
            "shares": 0, "plays": int(v.get("play") or 0),
            "duration_s": _bili_sec(v.get("duration")),
            "url": "https://www.bilibili.com/video/" + str(v.get("bvid")),
            "cover": v.get("pic"),
            "published_at": (datetime.fromtimestamp(v["pubdate"], TZ).isoformat()
                             if v.get("pubdate") else None),
        })
    return out


def _hg_num(text):
    """把「8945万热度」「140.1万收藏」「9.6分」解析成数字。"""
    if not text:
        return 0
    t = str(text)
    mult = 1
    if "亿" in t:
        mult = 100000000
    elif "万" in t:
        mult = 10000
    buf = ""
    for ch in t:
        if ch.isdigit() or ch == ".":
            buf += ch
        elif buf:
            break
    try:
        return int(float(buf) * mult)
    except Exception:
        return 0


def _hg_json(html, marker="_ROUTER_DATA"):
    """红果网页把整页数据塞在 <script> 里的 `_ROUTER_DATA = {...}`。
    这不是 JSON 接口，是服务端直出的 JS 对象字面量——所以不用签名、不用 App，纯 HTTP 就能拿。
    """
    i = html.find(marker)
    if i < 0:
        return None
    j = html.find("{", i)
    depth = 0
    ins = False
    esc = False
    for k in range(j, len(html)):
        c = html[k]
        if ins:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                ins = False
            continue
        if c == '"':
            ins = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                try:
                    return json.loads(html[j:k + 1])
                except Exception:
                    return None
    return None


def hongguo(rank_keys=("comic", "ai")):
    """红果热播榜：comic=漫剧榜，ai=AI剧榜。零成本（公开网页），带热度/评分/收藏/点赞/分享/题材。"""
    boards = {"comic": "rank/hot-comic-drama", "ai": "rank/hot-ai-drama"}
    out, seen = [], set()
    for key in rank_keys:
        url = "https://hongguoduanju.com/" + boards[key]
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
            with urllib.request.urlopen(req, timeout=45, context=CTX) as r:
                html = r.read().decode("utf-8", "replace")
        except Exception as e:
            LAST["error"] = "hongguo %s: %s" % (key, e)
            continue
        data = _hg_json(html)
        lst = []
        for v in ((data or {}).get("loaderData") or {}).values():
            if isinstance(v, dict) and "content" in v:
                lst = (v.get("content") or {}).get("rankList") or []
                break
        if not lst:
            LAST["error"] = "hongguo %s: 没解析到 rankList" % key
            continue
        for it in lst:
            sid = it.get("seriesId")
            if sid in seen:
                continue
            seen.add(sid)
            tags = it.get("tags") or []
            out.append({
                "platform": "hongguo", "video_id": sid,
                "title": (it.get("title") or "").strip()[:120],
                "author": (tags[1] if len(tags) > 1 else (tags[0] if tags else None)),
                "fans": None,
                "likes": _hg_num(it.get("likeText")),
                "comments": 0,
                "collects": _hg_num(it.get("favoriteText")),
                "shares": _hg_num(it.get("shareText")),
                # 红果不公开播放数，用「热度」当排序键（页面不展示 plays，排第几仍以红果自己的榜为准）
                "plays": _hg_num(it.get("heatText")),
                "duration_s": 0.0,
                "url": "https://hongguoduanju.com" + (it.get("href") or ""),
                "cover": it.get("cover"),
                "published_at": None,
                "board": "漫剧榜" if key == "comic" else "AI剧榜",
                "score": it.get("scoreText"),
                "tags": tags,
            })
        time.sleep(0.5)
    return out


def pick_weekly(rows, n=None):
    """周更格子按「播放/阅读」排，不套 MIN_FANS —— 漫剧爆款大量出自几百粉的小号。"""
    n = n or TOP_STORE
    rows = [r for r in rows if "_error" not in r and (r.get("plays") or r.get("likes"))]
    rows.sort(key=lambda r: -(r.get("plays") or 0))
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
        if len(picked) >= n:
            break
    for r in picked:
        f = r.get("fans") or 0
        r["like_fan_ratio"] = round(r["likes"] / f, 2) if f and r["likes"] else None
    return picked


def write_cell(conn, day, scanned_at, kw, plat, picked):
    conn.execute("DELETE FROM pulse_items WHERE snapshot_date=? AND keyword=? AND platform=?",
                 (day, kw, plat))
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
    conn.commit()
    return len(picked)


def carry_forward(conn, day, kw, plat):
    """非周更日：把最近一次的格子原样搬到今天，让看板一周内都能看到。零 API 成本。"""
    row = conn.execute(
        "SELECT MAX(snapshot_date) d FROM pulse_items WHERE keyword=? AND platform=? AND snapshot_date<?",
        (kw, plat, day)).fetchone()
    if not row or not row[0]:
        return 0
    src = row[0]
    conn.execute("DELETE FROM pulse_items WHERE snapshot_date=? AND keyword=? AND platform=?",
                 (day, kw, plat))
    conn.execute(
        """INSERT INTO pulse_items
           (snapshot_date, scanned_at, keyword, platform, rank, video_id, title, author,
            fans, likes, comments, collects, shares, plays, duration_s, like_fan_ratio,
            url, cover, published_at, raw)
           SELECT ?, scanned_at, keyword, platform, rank, video_id, title, author,
                  fans, likes, comments, collects, shares, plays, duration_s, like_fan_ratio,
                  url, cover, published_at, raw
           FROM pulse_items WHERE snapshot_date=? AND keyword=? AND platform=?""",
        (day, src, kw, plat))
    conn.commit()
    return 1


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
    daily_kws = [] if ONLY_WEEKLY else KEYWORDS   # PULSE_ONLY_WEEKLY=1：跳过日常抖音/TikTok 两格
    for kw, kw_en in daily_kws:
        # 2026-12-01：小红书从 tikhub 摘掉（长期 400/503，白烧调用），改到周更走 rnote
        for plat, fn, k in (("douyin", douyin, kw), ("tiktok", tiktok, kw_en)):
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

    # ---- 周更格子：漫剧（小红书走 rnote 带阅读数 / B 站走 tikhub）----
    # 不绑星期几：按「距上次周更是否满 N 天」判断。好处是首次部署立刻填充，
    # 也不会因为当天没跑成而整整漏掉一周（周二部署、按周一算就会白等 6 天）。
    _w = conn.execute("SELECT value FROM meta WHERE key='pulse_last_weekly'").fetchone()
    weekly = True
    if not FORCE_WEEKLY and _w and _w[0]:
        try:
            weekly = (now - datetime.fromisoformat(_w[0])).days >= WEEKLY_EVERY_DAYS
        except Exception:
            weekly = True
    print("周更格子：%s（上次 %s）" % ("跑" if weekly else "沿用上次", (_w[0] if _w else "无")), flush=True)
    for kw in WEEKLY_KEYWORDS:
        plats = [("xhs", xhs_rnote), ("bilibili", bilibili)]
        if kw in WEEKLY_HONGGUO_KEYWORDS:
            plats.append(("hongguo", lambda _kw: hongguo()))
        for plat, fn in plats:
            if weekly:
                LAST["error"] = None
                rows = fn(kw)
                err = LAST["error"]
                picked = pick_weekly([r for r in rows if "_error" not in r])
                report.append({"keyword": kw, "platform": plat, "fetched": len(rows),
                               "picked": len(picked),
                               "error": err if picked == 0 else None,
                               "warn": err if picked else None})
                print("  %-6s %-8s 抓 %3d，入榜 %2d%s" % (kw, plat, len(rows), len(picked),
                                                          ("（%s）" % err) if err else ""), flush=True)
                if picked:
                    total += write_cell(conn, day, scanned_at, kw, plat, picked)
            else:
                n = carry_forward(conn, day, kw, plat)
                report.append({"keyword": kw, "platform": plat, "fetched": 0, "picked": n,
                               "error": None, "warn": None if n else "无历史数据可沿用"})
                print("  %-6s %-8s 沿用上次 %d 条" % (kw, plat, n), flush=True)

    if weekly and any(c["keyword"] in WEEKLY_KEYWORDS and c["picked"] for c in report):
        conn.execute("INSERT INTO meta(key,value) VALUES('pulse_last_weekly',?) "
                     "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (scanned_at,))
    conn.execute("INSERT INTO meta(key,value) VALUES('pulse_last_scan',?) "
                 "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (scanned_at,))
    conn.execute("INSERT INTO meta(key,value) VALUES('pulse_last_report',?) "
                 "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (json.dumps({"date": day, "scanned_at": scanned_at, "cells": report,
                              "failed": [c for c in report if c["error"] or c["picked"] == 0],
                              "api_calls": CALLS["n"], "budget": BUDGET,
                               "rn_calls": RCALLS["n"], "rn_budget": RN_BUDGET,
                               "weekly": weekly},
                             ensure_ascii=False),))
    conn.commit()
    conn.close()
    log_rn_cost()
    print("完成：%d 条写入 %s（API 调用 %d/%d 次）" % (total, DB, CALLS["n"], BUDGET), flush=True)


if __name__ == "__main__":
    main()
