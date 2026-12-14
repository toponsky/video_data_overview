/**
 * API + 静态托管
 * 开发：tsx watch server/index.ts（Vite 时代理 /api）
 * 生产：npm run build && npm start
 */
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { q, getMeta } from "./db.ts";
import { listReports, getReport, upsertReport, deleteReport } from "./reports.ts";
import { listCompany, upsertCompany, patchCompany } from "./company.ts";

import { registerCustom } from "./custom.ts";
const app = new Hono();


registerCustom(app);
type PlatformRow = Record<string, any>;
type VideoRow = Record<string, any>;

const loadPlatforms = (): PlatformRow[] => q((db) =>
  db.prepare("SELECT * FROM platforms ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END, sort_order").all() as PlatformRow[]);

const loadVideos = (pid: string): VideoRow[] => q((db) =>
  thumbFromLedger(db.prepare("SELECT * FROM videos WHERE platform_id=? ORDER BY views DESC").all(pid) as VideoRow[]));

/** 平台内播放分位 */
/** 用发布台账里的标题→源文件名映射，给缺缩略图的视频补 /thumbs/<file>.jpg */
function thumbFromLedger(videos: VideoRow[]) {
  let map: { title: string; source_file: string }[] = [];
  try {
    map = q((db) => db.prepare(
      "SELECT DISTINCT title, source_file FROM publish_events WHERE source_file IS NOT NULL AND title IS NOT NULL"
    ).all() as any[]);
  } catch { return videos; }
  if (!map.length) return videos;
  return videos.map((v) => {
    if (v.thumb_url) return v;
    // 采集器按作品 id 存的缩略图
    const byId = join(process.cwd(), "data", "thumbs", v.platform_id, `${v.id}.jpg`);
    if (existsSync(byId)) return { ...v, thumb_url: `/thumbs/${v.platform_id}/${v.id}.jpg` };
    const t = String(v.title || "").trim();
    const hit = map.find((m) => t && (t === m.title || t.startsWith(m.title.slice(0, 12)) || m.title.startsWith(t.slice(0, 12))));
    if (!hit) return v;
    const base = hit.source_file.replace(/\.[^.]+$/, "");
    return { ...v, thumb_url: `/thumbs/${base}.jpg` };
  });
}

function withPercentile(videos: VideoRow[]) {
  const sorted = videos.map((v) => v.views).sort((a, b) => a - b);
  return videos.map((v) => {
    const idx = sorted.findIndex((x) => x >= v.views);
    const pct = Math.round(((idx < 0 ? sorted.length : idx + 1) / sorted.length) * 100);
    return { ...v, capabilities: undefined, views_pct: pct };
  });
}

function platformDTO(p: PlatformRow, videos: VideoRow[]) {
  const imp = videos.reduce((a, v) => a + (v.impressions || 0), 0);
  const viewsFromImp = videos.reduce((a, v) => a + ((v.ctr || 0) / 100) * (v.impressions || 0), 0);
  return {
    id: p.id, label: p.label, label_en: p.label_en, color: p.color, home: p.home,
    status: p.status, account: p.account, period: p.period, followers: p.followers,
    capabilities: JSON.parse(p.capabilities || "{}"),
    notes: p.notes, login: p.login, has_collector: !!p.has_collector, updated_at: p.updated_at,
    videos,
    totals: {
      views: videos.reduce((a, v) => a + (v.views || 0), 0),
      videos: videos.length,
      impressions: (imp || null) as number | null,
      ctr: (imp ? +((viewsFromImp / imp) * 100).toFixed(1) : null) as number | null,
      likes: null as number | null,
      comments: null as number | null,
      engagement: videos.reduce((a, v) => a + (v.likes || 0) + (v.comments || 0) + (v.shares || 0) + (v.favorites || 0), 0),
    },
  };
}

/* ---------------- API ---------------- */


/* ---------------- 公司发布 ---------------- */

app.get("/api/company", (c) => {
  const day = c.req.query("day") || undefined;
  return c.json(listCompany(day));
});

app.post("/api/company", async (c) => {
  const body = await c.req.json();
  if (!body?.slug) return c.json({ error: "slug required" }, 400);
  return c.json(upsertCompany(body));
});

app.patch("/api/company/:slug", async (c) => {
  const body = await c.req.json();
  const row = patchCompany(c.req.param("slug"), body);
  if (!row) return c.json({ error: "not found or empty patch" }, 404);
  return c.json(row);
});

app.get("/api/health", (c) => c.json({ ok: true, last_import: getMeta("last_import"), now: new Date().toISOString() }));

app.get("/api/overview", (c) => {
  // 2026-12-11 Owner 口径：YouTube 彻底不发 → 从总览/侧栏/页面里整体移除（数据仍采集，只是不展示）
  const platforms = loadPlatforms()
    .filter((p) => p.id !== "youtube")
    .map((p) => {
      const videos = loadVideos(p.id);
      return platformDTO(p, withPercentile(videos));
    });
  const active = platforms.filter((p) => p.videos.length);
  return c.json({
    platforms,
    generated_at: getMeta("last_import"),
    totals: {
      views: active.reduce((a, p) => a + p.totals.views, 0),
      videos: active.reduce((a, p) => a + p.totals.videos, 0),
      followers: active.reduce((a, p) => a + (p.followers || 0), 0),
      active: active.length,
      platforms: platforms.length,
    },
    topVideos: active
      .flatMap((p) => p.videos.map((v) => ({ ...v, pid: p.id, plabel: p.label, color: p.color })))
      .sort((a, b) => b.views - a.views)
      .slice(0, 12),
  });
});

app.get("/api/platforms/:id", (c) => {
  const p = loadPlatforms().find((x) => x.id === c.req.param("id"));
  if (!p) return c.json({ error: "platform not found" }, 404);
  return c.json(platformDTO(p, withPercentile(loadVideos(p.id))));
});

app.get("/api/videos/:pid/:vid", (c) => {
  const pid = c.req.param("pid");
  const videos = withPercentile(loadVideos(pid));
  const video = videos.find((v) => v.id === c.req.param("vid"));
  if (!video) return c.json({ error: "video not found" }, 404);
  const peers = videos.filter((v) => v.id !== video.id);
  const median = (arr: number[]) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };
  // 历史快照（每天一条）
  const history = q((db) => db.prepare(
    "SELECT captured_on, updated_at, views, likes, comments, shares, favorites FROM video_metrics WHERE platform_id=? AND video_id=? ORDER BY captured_on"
  ).all(pid, c.req.param("vid")) as VideoRow[]);

  // 相对上一条快照的增量
  let delta = null;
  if (history.length >= 2) {
    const a = history[history.length - 2], b = history[history.length - 1];
    delta = {
      views: (b.views || 0) - (a.views || 0),
      likes: (b.likes ?? 0) - (a.likes ?? 0),
      comments: (b.comments ?? 0) - (a.comments ?? 0),
      shares: (b.shares ?? 0) - (a.shares ?? 0),
      favorites: (b.favorites ?? 0) - (a.favorites ?? 0),
      days: Math.max(1, Math.round((new Date(b.captured_on).getTime() - new Date(a.captured_on).getTime()) / 864e5)),
    };
  }

  return c.json({
    video,
    history,
    delta,
    peers: peers.length,
    median: {
      views: median(peers.map((v) => v.views)),
      impressions: median(peers.map((v) => v.impressions || 0)),
      ctr: median(peers.map((v) => v.ctr || 0)),
    },
    rank: videos.filter((v) => v.views > video.views).length + 1,
    sameTag: peers.filter((v) => v.tag === video.tag).slice(0, 8),
  });
});

app.get("/api/compare", (c) => {
  const from = c.req.query("from") || "";
  const to = c.req.query("to") || "";
  const inRange = (iso: string | null) => {
    if (!iso) return !from && !to;
    const t = new Date(iso).getTime();
    if (from && t < new Date(from + "T00:00:00").getTime()) return false;
    if (to && t > new Date(to + "T23:59:59").getTime()) return false;
    return true;
  };
  const platforms = loadPlatforms().map((p) => {
    const vs = withPercentile(loadVideos(p.id)).filter((v) => inRange(v.published_at));
    return { ...platformDTO(p, vs) };
  });
  const tags = [...new Set(platforms.flatMap((p) => p.videos.map((v: VideoRow) => v.tag)))].filter((t) => t && t !== "其他");
  const matrix = tags.map((tag) => {
    const cell: Record<string, any> = {};
    for (const p of platforms) {
      const vs = p.videos.filter((v: VideoRow) => v.tag === tag);
      cell[p.id] = vs.length
        ? {
            n: vs.length,
            index: Math.round(vs.reduce((a: number, v: VideoRow) => a + v.views_pct, 0) / vs.length),
            best: vs[0]?.title,
          }
        : null;
    }
    return { tag, cell };
  });
  return c.json({ platforms: platforms.map((p) => ({ id: p.id, label: p.label, color: p.color })), matrix });
});

/**
 * 聚合指标：两种口径
 *   mode=publish  该期间「发布」的视频的累计指标（评估内容质量）
 *   mode=delta    该期间内指标的「增长」（运营效果，需要至少两个快照）
 */
app.get("/api/metrics", (c) => {
  const from = c.req.query("from") || "";
  const to = c.req.query("to") || "";
  const mode = c.req.query("mode") === "delta" ? "delta" : "publish";

  const platforms = loadPlatforms();
  const out: any = { mode, from, to, platforms: {}, totals: {}, coverage: { videos: 0, with_baseline: 0 } };
  const T = { views: 0, likes: 0, comments: 0, shares: 0, favorites: 0, impressions: 0, videos: 0 };

  for (const p of platforms) {
    const videos = loadVideos(p.id);
    const caps = JSON.parse(p.capabilities || "{}");
    const acc = { views: 0, likes: 0, comments: 0, shares: 0, favorites: 0, impressions: 0, videos: 0 };
    let withBaseline = 0;

    if (mode === "publish") {
      const inRange = videos.filter((v) => {
        if (!v.published_at) return !from && !to;
        const t = new Date(v.published_at).getTime();
        if (from && t < new Date(from + "T00:00:00").getTime()) return false;
        if (to && t > new Date(to + "T23:59:59").getTime()) return false;
        return true;
      });
      for (const v of inRange) {
        acc.views += v.views || 0;
        acc.likes += caps.likes ? (v.likes || 0) : 0;
        acc.comments += caps.comments ? (v.comments || 0) : 0;
        acc.shares += caps.shares ? (v.shares || 0) : 0;
        acc.favorites += caps.favorites ? (v.favorites || 0) : 0;
        acc.impressions += v.impressions || 0;
        acc.videos++;
      }
    } else {
      // 增量：每个视频取 <=to 的最新快照，和 <from 的最后一条快照相减
      const rows = q((db) => db.prepare(
        "SELECT video_id, captured_on, views, likes, comments, shares, favorites FROM video_metrics WHERE platform_id=? ORDER BY video_id, captured_on"
      ).all(p.id) as VideoRow[]);
      const byVideo = new Map<string, VideoRow[]>();
      for (const r of rows) {
        if (!byVideo.has(r.video_id)) byVideo.set(r.video_id, []);
        byVideo.get(r.video_id)!.push(r);
      }
      for (const [, list] of byVideo) {
        const latest = [...list].reverse().find((r) => !to || r.captured_on <= to);
        const base = [...list].reverse().find((r) => from && r.captured_on < from);
        if (!latest) continue;
        if (!base) { withBaseline; continue; }
        withBaseline++;
        acc.views += (latest.views || 0) - (base.views || 0);
        acc.likes += caps.likes ? (latest.likes || 0) - (base.likes || 0) : 0;
        acc.comments += caps.comments ? (latest.comments || 0) - (base.comments || 0) : 0;
        acc.shares += caps.shares ? (latest.shares || 0) - (base.shares || 0) : 0;
        acc.favorites += caps.favorites ? (latest.favorites || 0) - (base.favorites || 0) : 0;
        acc.videos++;
      }
      out.coverage.videos += byVideo.size;
      out.coverage.with_baseline += withBaseline;
    }

    out.platforms[p.id] = { ...acc, capabilities: caps };
    for (const k of Object.keys(T) as (keyof typeof T)[]) T[k] += acc[k] || 0;
  }

  out.totals = T;
  return c.json(out);
});

/**
 * 增量 Top：按「这段时间内的增长」给视频排名
 * （需要每个视频至少两个快照，YouTube 已回填一年，其余平台从接入日累积）
 */
app.get("/api/top-delta", (c) => {
  const from = c.req.query("from") || "";
  const to = c.req.query("to") || "";
  const limit = Math.min(Number(c.req.query("limit") || 12), 50);
  const only = c.req.query("platform") || "";
  // 区间天数，用于算日均增速
  const days = from && to
    ? Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 864e5))
    : 30;

  const rows = q((db) => db.prepare(`
    SELECT m.platform_id, m.video_id, m.captured_on, m.views, m.likes, m.comments, m.shares,
           v.title, v.url, v.published_at, v.type, v.tag
    FROM video_metrics m JOIN videos v
      ON v.platform_id = m.platform_id AND v.id = m.video_id
    ORDER BY m.video_id, m.captured_on
  `).all() as VideoRow[]);

  const byVideo = new Map<string, VideoRow[]>();
  for (const r of rows) {
    const k = `${r.platform_id}|${r.video_id}`;
    if (!byVideo.has(k)) byVideo.set(k, []);
    byVideo.get(k)!.push(r);
  }

  const out: any[] = [];
  for (const [, list] of byVideo) {
    const latest = [...list].reverse().find((r) => !to || r.captured_on <= to);
    const base = [...list].reverse().find((r) => from && r.captured_on < from);
    if (!latest || !base) continue;
    const d = {
      platform: latest.platform_id,
      id: latest.video_id,
      title: latest.title,
      url: latest.url,
      published_at: latest.published_at,
      type: latest.type,
      tag: latest.tag,
      views: (latest.views || 0) - (base.views || 0),
      likes: (latest.likes || 0) - (base.likes || 0),
      comments: (latest.comments || 0) - (base.comments || 0),
      shares: (latest.shares || 0) - (base.shares || 0),
      total: latest.views || 0,
    };
    if (only && d.platform !== only) continue;
    d.days = days;
    d.per_day = +(d.views / days).toFixed(2);
    d.age_days = d.published_at
      ? Math.max(0, Math.round((Date.now() - new Date(d.published_at).getTime()) / 864e5))
      : null;
    if (d.views !== 0 || d.likes !== 0) out.push(d);
  }
  out.sort((a, b) => b.views - a.views);
  return c.json({ from, to, items: out.slice(0, limit), candidates: out.length });
});

// 小红书笔记详细指标（当日）
app.get("/api/xhs-notes", (c) => {
  const date = String(c.req.query("date") || new Date().toISOString().slice(0, 10));
  const rows = q((db) => db.prepare(`
    SELECT id, title, published_at, url, views, likes, comments, shares, favorites,
           impressions, exit_2s_rate, finish_5s_rate, full_view_rate, avg_watch_s,
           followers_gain, interaction_rate
    FROM videos
    WHERE platform_id='xhs' AND substr(published_at,1,10)=?
      AND EXISTS (
        SELECT 1 FROM publish_events e
        WHERE e.platform='xhs' AND e.day=?
          AND (e.title IS NOT NULL AND (
                videos.title = e.title
             OR videos.title LIKE substr(e.title,1,12) || '%'
          ))
      )
    ORDER BY published_at DESC
  `).all(date, date) as any[]);
  const avg = rows.length
    ? {
        av: rows.reduce((a, r) => a + (r.views || 0), 0) / rows.length,
        fv: rows.reduce((a, r) => a + (r.full_view_rate || 0), 0) / rows.length,
        wt: rows.reduce((a, r) => a + (r.avg_watch_s || 0), 0) / rows.length,
        imp: rows.reduce((a, r) => a + (r.impressions || 0), 0),
      }
    : null;
  const day = avg;
  return c.json({ date, notes: rows, avg: day });
});

app.get("/api/publish", (c) => {
  const days = Math.min(Number(c.req.query("days") || 30), 180);
  const events = q((db) => db.prepare(
    `SELECT e.*, a.archived_at AS archived_at
       FROM publish_events e
       LEFT JOIN video_archives a ON a.source_file = e.source_file
      WHERE e.platform <> 'youtube'
      ORDER BY e.started_at DESC LIMIT 5000`
  ).all() as VideoRow[]);

  // 重试 = 同平台同一天「失败之后又成功」的次数（文案会重写，标题对不上，不能按标题分组）
  const retryByDayPlatform = new Map<string, number>();
  const grouped = new Map<string, VideoRow[]>();
  for (const e of [...events].reverse()) {
    const k = `${e.day}|${e.platform}`;
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k)!.push(e);
  }
  for (const [k, list] of grouped) {
    let fails = 0, retries = 0;
    for (const e of list) {
      if (e.status === "failed") fails++;
      else if (e.status === "success" && fails > 0) retries = Math.min(retries + 1, fails);
    }
    retryByDayPlatform.set(k, retries);
  }

  const byDay = new Map<string, any>();
  for (const e of events) {
    if (!byDay.has(e.day)) byDay.set(e.day, { day: e.day, platforms: {}, total: 0, ok: 0, bad: 0 });
    const d = byDay.get(e.day);
    const p = (d.platforms[e.platform] ??= { n: 0, ok: 0, bad: 0, pending: 0, retries: 0 });
    p.n++;
    d.total++;
    if (e.status === "success") { p.ok++; d.ok++; }
    else if (e.status === "failed") { p.bad++; d.bad++; }
    else p.pending++;
    p.retries = retryByDayPlatform.get(`${e.day}|${e.platform}`) ?? 0;
  }

  // 每条发布事件挂上作品指标（按平台 + 标题前 12 字匹配）
  const vids = q((db) => db.prepare(
    "SELECT platform_id, title, views, likes, shares, comments, url FROM videos"
  ).all() as any[]);
  const metricKey = (t: string | null) => (t || "").trim().slice(0, 12);
  const metricMap = new Map<string, any>();
  for (const v of vids) {
    const k = `${v.platform_id}|${metricKey(v.title)}`;
    if (!metricMap.has(k)) metricMap.set(k, v);
  }
  for (const e of events as any[]) {
    const m = metricMap.get(`${e.platform}|${metricKey(e.title)}`);
    if (m) {
      e.metrics = { views: m.views ?? 0, likes: m.likes ?? 0, shares: m.shares ?? 0, comments: m.comments ?? 0 };
      if (!e.url && m.url) e.url = m.url;
    }
  }

  // 各平台粉丝数
  const followers: Record<string, number | null> = {};
  for (const r of q((db) => db.prepare("SELECT id, followers FROM platforms").all() as any[])) {
    followers[r.id] = r.followers ?? null;
  }

  const dayList = [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, days);
  const sum = (arr: any[], k: string) => arr.reduce((a, x) => a + (x[k] || 0), 0);
  let keepalive: any = null;
  try {
    const raw = q((db) => db.prepare("SELECT value FROM meta WHERE key='platform_keepalive'").get() as any);
    if (raw?.value) keepalive = JSON.parse(raw.value);
  } catch { /* 忽略 */ }

  return c.json({
    days: dayList,
    followers,
    keepalive,
    events: events.slice(0, 5000),
    totals: {
      attempts: sum(dayList, "total"),
      ok: sum(dayList, "ok"),
      bad: sum(dayList, "bad"),
      retries: dayList.reduce((a, d) => a + Object.values(d.platforms).reduce((x: number, p: any) => x + p.retries, 0), 0),
      days: dayList.length,
    },
  });
});

app.get("/api/snapshots/:id", (c) =>
  c.json(q((db) => db.prepare("SELECT * FROM snapshots WHERE platform_id=? ORDER BY captured_at").all(c.req.param("id")))));

/* 采集流水：每次采集一行（只追加），?platform=&limit= 过滤 */
app.get("/api/runs", (c) => {
  const pid = c.req.query("platform");
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 100, 1), 2000);
  return c.json(q((db) => pid
    ? db.prepare("SELECT * FROM collect_runs WHERE platform_id=? ORDER BY run_at DESC, id DESC LIMIT ?").all(pid, limit)
    : db.prepare("SELECT * FROM collect_runs ORDER BY run_at DESC, id DESC LIMIT ?").all(limit)));
});


/* ---------------- 平台热榜：多平台关键词 Top10 快照 ---------------- */

const PULSE_PLATFORMS = [
  { id: "douyin", label: "抖音", color: "#fe2c55" },
  { id: "tiktok", label: "TikTok", color: "#25f4ee" },
  { id: "xhs", label: "小红书", color: "#ff2442" },
  // 2026-12-01：漫剧周更格子。B 站走 tikhub；红果无可用 API，暂不上榜。
  { id: "bilibili", label: "B站", color: "#00a1d6" },
  // 红果：网页版服务端直出（_ROUTER_DATA），零成本抓，带热度/评分/收藏
  { id: "hongguo", label: "红果", color: "#ff6a00" },
];

const fmt = (n: number | null | undefined) =>
  n == null ? "—" : n >= 1e8 ? (n / 1e8).toFixed(1) + "亿" : n >= 1e4 ? (n / 1e4).toFixed(1) + "万" : String(Math.round(n));


/* ---------------- 热榜分析：什么样的容易火 / 怎么拍 / 和现状比 ---------------- */

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const r1 = (x: number) => +x.toFixed(1);

// 我们自己这两天产出的样片（未发布，只能比属性，不能比数据）
const OUR_FILMS = [
  { name: "孩子玩手机四步", dur: 57, form: "口播 + 素材混剪", source: "Pexels 实拍空镜", subs: "全片烧录", hook: "「妈妈我想玩手机」对话开场" },
  { name: "AI 唱歌 · 我不知道该往哪儿走", dur: 21, form: "数字人唱歌", source: "实拍歌手图 + InfiniteTalk", subs: "副歌字幕", hook: "第一句直接进唱" },
  { name: "老板开会（搞笑剧情）", dur: 15, form: "AI 生成的真人情景剧", source: "Flux2 出图 + InfiniteTalk", subs: "全片烧录", hook: "「我只说两句」" },
  { name: "模板测试 · 第二首歌", dur: 12, form: "数字人唱歌", source: "同上", subs: "全片烧录", hook: "无" },
];

function pulseAnalysis(rows: any[], own: any[], platforms: any[]) {
  const label = (pid: string) => (platforms.find((p) => p.id === pid) || { label: pid }).label;
  const withRatio = rows.filter((r) => r.like_fan_ratio != null);

  // 时长分档
  const durBucketDefs = [
    { name: "≤15s", test: (d: number) => d > 0 && d <= 15 },
    { name: "15–30s", test: (d: number) => d > 15 && d <= 30 },
    { name: "30–60s", test: (d: number) => d > 30 && d <= 60 },
    { name: "60–180s", test: (d: number) => d > 60 && d <= 180 },
    { name: ">180s", test: (d: number) => d > 180 },
  ];
  const duration = durBucketDefs.map((b) => {
    const g = withRatio.filter((r) => b.test(r.duration_s || 0));
    return {
      name: b.name, n: g.length,
      median_ratio: r1(median(g.map((r) => r.like_fan_ratio))),
      median_likes: Math.round(median(g.map((r) => r.likes || 0))),
    };
  });
  const durAll = rows.map((r) => r.duration_s || 0).filter((d) => d > 0);
  const medDur = Math.round(median(durAll));
  const minN = Math.max(6, Math.round(rows.length * 0.1));
  const bestDur = [...duration].filter((d) => d.n >= minN).sort((a, b) => b.median_ratio - a.median_ratio)[0] || null;

  // 粉丝分档
  const fansDefs = [
    { name: "<5千", test: (f: number) => f > 0 && f < 5000 },
    { name: "5千–2万", test: (f: number) => f >= 5000 && f < 20000 },
    { name: "2万–10万", test: (f: number) => f >= 20000 && f < 100000 },
    { name: "10万+", test: (f: number) => f >= 100000 },
  ];
  const fans = fansDefs.map((b) => {
    const g = withRatio.filter((r) => b.test(r.fans || 0));
    return { name: b.name, n: g.length, median_ratio: r1(median(g.map((r) => r.like_fan_ratio))) };
  });
  const fansKnown = rows.filter((r) => r.fans).map((r) => r.fans);
  const medFans = Math.round(median(fansKnown));
  const lowFanShare = fansKnown.length ? Math.round((fansKnown.filter((f) => f < 10000).length / fansKnown.length) * 100) : 0;

  // 互动结构
  const sum = (k: string) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const L = sum("likes"), C = sum("collects"), M = sum("comments"), S = sum("shares");
  const sharePerLike = L ? r1(S / L) : 0;
  const collectPerLike = L ? r1(C / L) : 0;

  // 标题特征
  const titles = rows.map((r) => r.title || "").filter(Boolean);
  const tagPct = titles.length ? Math.round((titles.filter((t) => t.includes("#")).length / titles.length) * 100) : 0;
  const digitPct = titles.length ? Math.round((titles.filter((t) => /\d/.test(t)).length / titles.length) * 100) : 0;
  const qPct = titles.length ? Math.round((titles.filter((t) => /[?？吗怎么为什么]/.test(t)).length / titles.length) * 100) : 0;
  const avgTitle = titles.length ? Math.round(titles.reduce((a, t) => a + t.length, 0) / titles.length) : 0;

  // 平台对比
  const perPlatform = platforms.map((p) => {
    const g = withRatio.filter((r) => r.platform === p.id);
    return { id: p.id, label: p.label, n: g.length, median_ratio: r1(median(g.map((r) => r.like_fan_ratio))), median_dur: Math.round(median(g.map((r) => r.duration_s || 0))) };
  });

  // 粉丝基数大的品类：赞粉比天然被压低，单独提示
  const kwFans = [...new Set(rows.map((r) => r.keyword))].map((kw) => ({
    kw,
    med: Math.round(median(rows.filter((r) => r.keyword === kw && r.fans).map((r) => r.fans))),
  })).filter((x) => x.med >= 100000);

  // ---- 结论（每条都标 [数据] / [经验]） ----
  const rules: { text: string; src: "数据" | "经验" }[] = [];
  if (durAll.length) {
    rules.push({ src: "数据", text: `入榜视频的时长中位数是 ${medDur} 秒；` + (bestDur ? `${bestDur.name} 这一档的赞粉比中位数最高（${bestDur.median_ratio}，${bestDur.n} 条，均赞 ${bestDur.median_likes.toLocaleString()}）。` : "各档样本都不足 3 条，先不分档下结论。") });
    if (!bestDur) {
      const biggest = [...duration].sort((a, b) => b.n - a.n)[0];
      rules.push({ src: "数据", text: `各时长档样本都不足 10 条，暂不给时长结论；本次占比最大的是 ${biggest.name}（${biggest.n} 条）。` });
    } else if (bestDur.name === "≤15s") {
      rules.push({ src: "经验", text: `注意：≤15s 档位里小号占比高，赞粉比会被数学放大，别只看比值——同档均赞 ${bestDur.median_likes.toLocaleString()}，要结合绝对量看。` });
    }
  }
  if (fansKnown.length) {
    rules.push({ src: "数据", text: `入榜账号的粉丝中位数 ${medFans.toLocaleString()}，其中 ${lowFanShare}% 不到 1 万——榜单不是大号垄断。` });
  }
  if (L) {
    rules.push({ src: "数据", text: `每 1 个赞对应 ${sharePerLike} 次转发、${collectPerLike} 次收藏。转发/点赞越高，说明越「值得发给别人看」。` });
  }
  rules.push({ src: "数据", text: `标题里带 # 话题的占 ${tagPct}%，带数字的 ${digitPct}%，带疑问/反问的 ${qPct}%，平均 ${avgTitle} 字。` });
  const bestP = [...perPlatform].filter((p) => p.n >= 3).sort((a, b) => b.median_ratio - a.median_ratio)[0];
  if (bestP) {
    rules.push({ src: "数据", text: `同一天同一批关键词下，赞粉比中位数最高的是 ${bestP.label}（${bestP.median_ratio}），中位时长 ${bestP.median_dur} 秒。` });
  }
  if (kwFans.length) {
    rules.push({ src: "数据", text: `${kwFans.map((x) => `「${x.kw}」（中位粉丝 ${x.med.toLocaleString()}）`).join("、")} 这类内容靠的是媒体/大号体量，赞粉比天然被压到 0.0x，判断它们要看点赞和转发的绝对值。` });
  }
  if (rows.length < 80) {
    rules.push({ src: "数据", text: `本次样本只有 ${rows.length} 条（每格前 5），分档结论仅供参考，别当定论。` });
  }
  rules.push({ src: "经验", text: `前 3 秒必须给出「结论或冲突」，不要铺垫——这一条本次数据覆盖不到，属于通用经验，你可以在自己号上 A/B 验证。` });

  // ---- 怎么拍 ----
  const playbook: { text: string; src: "数据" | "经验" }[] = [];
  if (bestDur) {
    playbook.push({ src: "数据", text: `时长往 ${bestDur.name} 靠（这一档 ${bestDur.n} 条，赞粉比中位数 ${bestDur.median_ratio}）。` });
  } else {
    const biggest = [...duration].sort((a, b) => b.n - a.n)[0];
    playbook.push({ src: "数据", text: `时长样本还不足以下定论，先按占比最大的 ${biggest.name} 做（本次 ${biggest.n} 条），跑两周再看分档。` });
  }
  playbook.push({ src: "数据", text: `开头直接进冲突/结论，正文按「${qPct}% 的入榜标题用疑问句」的套路，用一句反问把观众钉住。` });
  playbook.push({ src: "数据", text: `标题一定带话题（${tagPct}% 都带）；数字是少数派（${digitPct}%），但带数字的更容易被识别，建议能用就用。` });
  playbook.push({ src: "数据", text: `把「值得转发」当目标：现在每赞 ${sharePerLike} 转，你的片子要么给情绪、要么给实用，才有转发动机。` });
  playbook.push({ src: "经验", text: `同一钩子拍 3 版（换开头 3 秒、换配音、换字幕位置），只在一条上花大力气不如三条各测一次。` });
  playbook.push({ src: "经验", text: `发布后 2 小时内看完播率和互动率，低于平台均值就换钩子重发，不要等第二天。` });

  // ---- 和现状比 ----
  const ownAgg = own.map((o) => ({
    id: o.platform_id,
    label: label(o.platform_id),
    n: o.n,
    avg_views: Math.round(o.avg_views || 0),
    max_views: Math.round(o.max_views || 0),
  })).filter((o) => o.n > 0);

  const benchAvgLikes = Math.round(L / Math.max(rows.length, 1));
  const bestOwn = ownAgg.reduce((a, b) => (b.avg_views > a.avg_views ? b : a), { avg_views: 0 } as any);

  const gaps: { text: string; src: "数据" | "经验" }[] = [];
  if (bestOwn && bestOwn.avg_views) {
    gaps.push({ src: "数据", text: `你目前表现最好的号（${bestOwn.label}）平均播放 ${bestOwn.avg_views.toLocaleString()}，最高 ${bestOwn.max_views.toLocaleString()}；入榜样本平均点赞 ${benchAvgLikes.toLocaleString()}。这是量级差，不是选题差一点。` });
  }
  {
    const ourMed = Math.round(median(OUR_FILMS.map((f) => f.dur)));
    const bounds: Record<string, [number, number]> = {
      "≤15s": [0, 15], "15–30s": [15, 30], "30–60s": [30, 60], "60–180s": [60, 180], ">180s": [180, 1e9],
    };
    if (bestDur && bounds[bestDur.name]) {
      const [lo, hi] = bounds[bestDur.name];
      const inBand = ourMed > lo && ourMed <= hi;
      gaps.push({ src: "数据", text: `我们样片时长中位数 ${ourMed} 秒，${inBand ? `正好落在最优档 ${bestDur.name} 里，时长这块不用改` : `不在最优档 ${bestDur.name} 内，需要调整`}。` });
    } else {
      gaps.push({ src: "数据", text: `我们样片时长中位数 ${ourMed} 秒；本次样本还定不出最优档（见「时长 × 赞粉比」）。` });
    }
  }
  gaps.push({ src: "经验", text: `我们四条样片全部「未发布」，所以没有任何真实数据可比。下一步要么发出去拿数据，要么先做 3 条同钩子不同开头的 A/B。` });
  gaps.push({ src: "数据", text: `入榜里 ${lowFanShare}% 是 1 万粉以下的号——粉丝量不是门槛。但「为什么上榜」（前 3 秒、完播率、发布时段）这几个接口拿不到，只能靠你自己号的数据验证。` });

  return {
    duration, fans, per_platform: perPlatform,
    stats: {
      med_dur: medDur, med_fans: medFans, low_fan_share: lowFanShare,
      share_per_like: sharePerLike, collect_per_like: collectPerLike,
      tag_pct: tagPct, digit_pct: digitPct, q_pct: qPct, avg_title: avgTitle,
      avg_likes: benchAvgLikes,
    },
    rules, playbook, gaps, own: ownAgg, our_films: OUR_FILMS,
  };
}


/** 今日生产 Brief：把当天数据翻译成「翻拍 agent 能直接吃的参数」 */
function pulseBrief(rows: any[], a: any, label: (id: string) => string) {
  const bands: Record<string, [number, number]> = {
    "≤15s": [8, 15], "15–30s": [15, 30], "30–60s": [25, 45], "60–180s": [60, 90], ">180s": [90, 150],
  };
  const minN = Math.max(6, Math.round(rows.length * 0.1));
  const usable = a.duration.filter((d: any) => d.n >= minN).sort((x: any, y: any) => y.median_ratio - x.median_ratio);
  const best = usable[0] || null;
  const target = best ? bands[best.name] : [15, 30];

  const top = [...rows].filter((r) => r.like_fan_ratio != null)
    .sort((x, y) => (y.like_fan_ratio || 0) - (x.like_fan_ratio || 0)).slice(0, 5);

  // 关键词层面：今天哪个词最能打
  const kwAgg = [...new Set(rows.map((r) => r.keyword))].map((kw) => {
    const g = rows.filter((r) => r.keyword === kw && r.like_fan_ratio != null);
    return { keyword: kw, n: g.length, median_ratio: g.length ? +median(g.map((r) => r.like_fan_ratio)).toFixed(2) : 0 };
  }).sort((x, y) => y.median_ratio - x.median_ratio);

  const avoid = a.duration.filter((d: any) => d.n >= minN).sort((x: any, y: any) => x.median_ratio - y.median_ratio)[0] || null;

  const lines = [
    `目标时长 ${target[0]}–${target[1]} 秒${best ? `（依据：${best.name} 档 ${best.n} 条，赞粉比中位 ${best.median_ratio}）` : "（样本不足，按经验默认）"}。`,
    `标题必须带 1 个 # 话题；能用数字就用（当前 ${a.stats.digit_pct}% 用数字）；疑问/反转句式占 ${a.stats.q_pct}%，可做开头钩子。`,
    `字幕全程烧录，1080×1920 竖屏；成片时长必须落在 ${target[0]}–${target[1]} 秒内（今天入榜中位时长 ${a.stats.med_dur} 秒，长片有市场但先做短档）。`,
    `优先题材：${kwAgg.slice(0, 2).map((k) => k.keyword).join("、")}。`,
    avoid ? `避开：${avoid.name} 这一档（赞粉比中位 ${avoid.median_ratio}，明显偏弱）。` : "",
    `发布后 2 小时记录：播放、完播、点赞、转发，回填到成片台账。`,
  ].filter(Boolean);

  return {
    target_seconds: target,
    target_source: best ? best.name : "经验默认",
    keywords_rank: kwAgg,
    title_rules: { hashtag_pct: a.stats.tag_pct, digit_pct: a.stats.digit_pct, question_pct: a.stats.q_pct, avg_len: a.stats.avg_title },
    examples: top.map((r) => ({ platform: label(r.platform), title: r.title, ratio: r.like_fan_ratio, likes: r.likes, fans: r.fans, url: r.url })),
    lines,
    prompt_block: lines.map((l) => "- " + l).join("\n"),
  };
}

app.get("/api/pulse", (c) => {
  const date = (c.req.query("date") || "").slice(0, 10);
  const dates = (q((db) => db.prepare(
    "SELECT DISTINCT snapshot_date d FROM pulse_items ORDER BY d DESC").all() as any[])).map((r) => r.d as string);
  const day = date || dates[0] || "";
  const DISPLAY_TOP = 5;
  // 2026-12-07 新增：?hours=24 只看「发布时间在最近 N 小时内」的视频。
  // 热榜按赞粉比排，长视频攒几天点赞就会霸榜；按发布时间一筛，剩下的才是「这两天正在起势」的。
  const hours = Math.min(720, Math.max(0, Number(c.req.query("hours") || 0) || 0));
  const cutoff = hours ? Date.now() - hours * 3600_000 : 0;
  const pubTs = (s: any) => {
    if (!s) return 0;
    const t = Date.parse(String(s).replace(" ", "T"));
    return Number.isNaN(t) ? 0 : t;
  };
  const allRows = day ? q((db) => db.prepare(
    "SELECT * FROM pulse_items WHERE snapshot_date=? ORDER BY keyword, platform, rank").all(day) as any[]) : [];
  const topRows = allRows.filter((r) => (r.rank || 99) <= DISPLAY_TOP);
  // 有时间筛选时在「全部入库条数（每格 TOP_STORE=20）」里筛，再取前 5；
  // 先截 Top5 再筛的话，新片永远进不了前 5（赞粉比拼不过攒了几天的老片），24h 会几乎全空。
  const rows = cutoff ? allRows.filter((r) => pubTs(r.published_at) >= cutoff) : topRows;
  if (!allRows.length) {
    return c.json({ date: day, dates, keywords: [], summary: null, platforms: PULSE_PLATFORMS });
  }

  const keywords = [...new Set(topRows.map((r) => r.keyword))];   // 词头保留，格子空了也看得见是哪个词没新片
  const slugs = [...new Set(rows.map((r) => r.platform))];

  const payload = keywords.map((kw) => ({
    keyword: kw,
    // 只给「这个关键词真有数据的平台」出列。否则一旦某个平台只覆盖了部分关键词
    // （2026-12-01 起小红书/B站只跑「AI漫剧」），其余关键词会多出成片空白卡片。
    platforms: slugs.filter((pid) => rows.some((r) => r.keyword === kw && r.platform === pid)).map((pid) => {
      const meta = PULSE_PLATFORMS.find((p) => p.id === pid) || { id: pid, label: pid, color: "#64748b" };
      const items = rows.filter((r) => r.keyword === kw && r.platform === pid)
        .sort((a, b) => (a.rank || 99) - (b.rank || 99))
        .slice(0, DISPLAY_TOP)
        .map((r, i) => ({
          rank: i + 1, title: r.title, author: r.author, fans: r.fans,
          likes: r.likes, comments: r.comments, collects: r.collects, shares: r.shares,
          plays: r.plays, duration_s: r.duration_s, ratio: r.like_fan_ratio,
          url: r.url, cover: r.cover, published_at: r.published_at, video_id: r.video_id,
        }));
      return { ...meta, items };
    }),
  }));

  // ---- 每日总结（规则化，不猜） ----
  const byPlat: Record<string, any[]> = {};
  for (const pid of slugs) byPlat[pid] = rows.filter((r) => r.platform === pid);
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  const best = [...rows].filter((r) => r.like_fan_ratio != null)
    .sort((a, b) => (b.like_fan_ratio || 0) - (a.like_fan_ratio || 0))[0];
  const kwPlat: { kw: string; pid: string; avg: number; n: number }[] = [];
  for (const kw of keywords) {
    for (const pid of slugs) {
      const g = rows.filter((r) => r.keyword === kw && r.platform === pid && r.like_fan_ratio != null);
      if (g.length) kwPlat.push({ kw, pid, avg: avg(g.map((r) => r.like_fan_ratio)), n: g.length });
    }
  }
  kwPlat.sort((a, b) => b.avg - a.avg);
  const label = (pid: string) => (PULSE_PLATFORMS.find((p) => p.id === pid) || { label: pid }).label;
  const missingFans = rows.filter((r) => !r.fans).length;
  // 2026-12-14：快照时间取当天所有行里最新的，而不是第一行（周更格久未刷时首行会是 7 天前的）
  const scanned = allRows.reduce((mx: string, r: any) => (String(r.scanned_at || "") > mx ? String(r.scanned_at) : mx), "");
  const dayAgeHours = scanned ? (Date.now() - Date.parse(scanned)) / 3600000 : null;

  const summary = {
    scanned_at: scanned,
    totals: { items: rows.length, videos: new Set(rows.map((r) => r.video_id)).size, keywords: keywords.length, platforms: slugs.length },
    per_platform: slugs.map((pid) => ({
      id: pid, label: label(pid),
      n: byPlat[pid].length,
      avg_ratio: +avg(byPlat[pid].map((r) => r.like_fan_ratio || 0)).toFixed(2),
      avg_likes: Math.round(avg(byPlat[pid].map((r) => r.likes || 0))),
    })),
    best: best ? { author: best.author || "(无昵称)", platform: label(best.platform), ratio: best.like_fan_ratio, likes: best.likes, fans: best.fans, url: best.url, title: best.title } : null,
    top_combo: kwPlat[0] || null,
    weak_combo: kwPlat[kwPlat.length - 1] || null,
    missing_fans: missingFans,
    lines: [] as string[],
  };

  const L = summary.lines;
  L.push(`本次扫描入库 ${allRows.length} 条（每格前 20），页面展示每格前 5 共 ${summary.totals.items} 条；覆盖 ${summary.totals.keywords} 个关键词 × ${summary.totals.platforms} 个平台。`);
  for (const p of summary.per_platform) {
    L.push(`${p.label}：入选 ${p.n} 条，平均赞粉比 ${p.avg_ratio}，平均点赞 ${fmt(p.avg_likes)}。`);
  }
  if (summary.best) {
    L.push(`最强单条：${summary.best.author}（${summary.best.platform}）赞粉比 ${summary.best.ratio?.toFixed(1)}，${fmt(summary.best.likes)} 赞 / ${fmt(summary.best.fans)} 粉。`);
  }
  if (summary.top_combo) {
    L.push(`最吃香的组合：「${summary.top_combo.kw}」在 ${label(summary.top_combo.pid)}，平均赞粉比 ${summary.top_combo.avg.toFixed(2)}（${summary.top_combo.n} 条）。`);
  }
  if (summary.weak_combo && kwPlat.length > 1) {
    L.push(`最不吃的组合：「${summary.weak_combo.kw}」在 ${label(summary.weak_combo.pid)}，平均赞粉比 ${summary.weak_combo.avg.toFixed(2)}。`);
  }
  if (missingFans > 0) {
    L.push(`注意：有 ${missingFans} 条取不到粉丝数（小红书接口不返回），这些条目的赞粉比为空，未参与均值。`);
  }

  const own = q((db) => db.prepare(
    "SELECT platform_id, COUNT(*) n, AVG(views) avg_views, MAX(views) max_views, AVG(likes) avg_likes FROM videos GROUP BY platform_id").all() as any[]);
  const analysis = pulseAnalysis(allRows, own, PULSE_PLATFORMS);
  const brief = pulseBrief(allRows, analysis, (id) => (PULSE_PLATFORMS.find((p) => p.id === id) || { label: id }).label);

  // 扫描健康度：哪个格子没数据 / 接口报了什么错
  let health: any = null;
  try {
    const raw = q((db) => db.prepare("SELECT value FROM meta WHERE key='pulse_last_report'").get() as any);
    if (raw?.value) {
      const rep = JSON.parse(raw.value);
      if (rep.date === day) {
        const cells = rep.cells || [];
        const empty = cells.filter((c: any) => c.picked === 0);
        const errored = cells.filter((c: any) => c.error);
        const uniq = [...new Set((errored as any[]).map((c: any) => {
          const m = String(c.error).match(/HTTP (\d+)/);
          return m ? "HTTP " + m[1] : String(c.error).slice(0, 60);
        }))];
        const stale = rows.length > 0 && empty.length === cells.length;
        health = {
          cells: cells.length,
          ok_cells: cells.length - empty.length,
          failed_cells: empty.length,
          errors: uniq,
          quota: (errored as any[]).some((c: any) => /HTTP 402/.test(String(c.error))),
          status: empty.length === 0 ? "ok" : (stale ? "failed" : "partial"),
          page_data_from: rows[0]?.scanned_at || null,
          api_calls: rep.api_calls ?? null,
          budget: rep.budget ?? null,
          cost_usd: rep.api_calls != null ? +(rep.api_calls * 0.007).toFixed(3) : null,
        };
      }
    }
  } catch { /* 忽略 */ }

  return c.json({ date: day, dates, keywords: payload, summary, analysis, brief, health,
                  freshness: { scanned_at: scanned, hours_old: dayAgeHours == null ? null : Math.round(dayAgeHours * 10) / 10,
                               stale: dayAgeHours != null && dayAgeHours > 48 },
                  filter: { hours, kept: rows.length, total: topRows.length }, platforms: PULSE_PLATFORMS });
});

/* ---------------- 日报 ---------------- */

app.get("/api/reports", (c) => {
  const num = (k: string) => (c.req.query(k) ? Number(c.req.query(k)) : undefined);
  const data = listReports({
    kind: c.req.query("kind") || undefined,
    query: c.req.query("q") || undefined,
    from: c.req.query("from") || undefined,
    to: c.req.query("to") || undefined,
    limit: num("limit"),
    offset: num("offset"),
  });
  return c.json(data);
});

app.get("/api/reports/:key", (c) => {
  const r = getReport(c.req.param("key"));
  return r ? c.json(r) : c.json({ error: "not found" }, 404);
});

app.post("/api/reports", async (c) => {
  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid json" }, 400);
  }
  if (!body?.kind || !body?.slug || !body?.title || !body?.body_md) {
    return c.json({ error: "kind / slug / title / body_md 必填" }, 400);
  }
  const res = upsertReport({
    kind: String(body.kind),
    slug: String(body.slug),
    title: String(body.title),
    summary: body.summary ?? null,
    body_md: String(body.body_md),
    tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
    published_at: body.published_at || undefined,
    source: body.source || "agent",
  });
  return c.json({ ok: true, ...res }, res.created ? 201 : 200);
});

app.delete("/api/reports/:id", (c) => {
  const ok = deleteReport(Number(c.req.param("id")));
  return ok ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
});

/* ---------------- 静态 ---------------- */

// 封面图（本地缓存，避免平台签名 URL 过期）
app.use("/thumbs/*", serveStatic({ root: "./data" }));
// 中台成片/封面（公司条目）：文件由 upload_assets.py 传到 data/assets，**不要删这两行**
// 2026-11-27、2026-11-28 两次事故都是换版后这两行丢失，链接回退成 399 字节 HTML（Range 仍回 206）
app.use("/videos/*", serveStatic({ root: "./data/assets" }));
app.use("/covers/*", serveStatic({ root: "./data/assets" }));

const isProd = process.env.NODE_ENV === "production";
if (isProd) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

const port = Number(process.env.PORT || 8787);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API 就绪 http://localhost:${info.port}${isProd ? "（已托管 dist/）" : ""}`);
});
