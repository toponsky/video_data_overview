/**
 * API + 静态托管
 * 开发：tsx watch server/index.ts（Vite 时代理 /api）
 * 生产：npm run build && npm start
 */
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { q, getMeta } from "./db.ts";

const app = new Hono();

type PlatformRow = Record<string, any>;
type VideoRow = Record<string, any>;

const loadPlatforms = (): PlatformRow[] => q((db) =>
  db.prepare("SELECT * FROM platforms ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'pending' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END, sort_order").all() as PlatformRow[]);

const loadVideos = (pid: string): VideoRow[] => q((db) =>
  db.prepare("SELECT * FROM videos WHERE platform_id=? ORDER BY views DESC").all(pid) as VideoRow[]);

/** 平台内播放分位 */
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

app.get("/api/health", (c) => c.json({ ok: true, last_import: getMeta("last_import"), now: new Date().toISOString() }));

app.get("/api/overview", (c) => {
  const platforms = loadPlatforms().map((p) => {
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

app.get("/api/publish", (c) => {
  const days = Math.min(Number(c.req.query("days") || 30), 180);
  const events = q((db) => db.prepare(
    "SELECT * FROM publish_events ORDER BY started_at DESC LIMIT 400"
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

  const dayList = [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, days);
  const sum = (arr: any[], k: string) => arr.reduce((a, x) => a + (x[k] || 0), 0);
  return c.json({
    days: dayList,
    events: events.slice(0, 120),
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

/* ---------------- 静态 ---------------- */

const isProd = process.env.NODE_ENV === "production";
if (isProd) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

const port = Number(process.env.PORT || 8787);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API 就绪 http://localhost:${info.port}${isProd ? "（已托管 dist/）" : ""}`);
});
