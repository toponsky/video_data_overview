/**
 * 自定义路由集中注册。
 * 只需在 index.ts 里有一行：registerCustom(app);
 * 丢了就跑 scripts/ensure_routes.py 补回来。
 */
import { q, setMeta, getMeta } from "./db.ts";
import { listChannelStats, getRetention } from "./videoStats.ts";
import { listReviews, upsertReview } from "./reviews.ts";
import { listCost, addCost, voidCost } from "./cost.ts";
import { listBalances, recordBalances } from "./balances.ts";
import { addGpuSample, listGpuDaily, listGpuHourly, listGpuDayCurve } from "./gpu.ts";
import { listLines, listAssets, selectOption, addOption, addRequest, listRequests, resolveRequest, selectionsFor, pruneOptions, deleteOption, deleteItem } from "./assets.ts";

export function registerCustom(app: any) {
  // 三平台登录保活心跳（Mac 上的 platform_keepalive.py 每次跑完 POST 上来）
  // 跨平台发布结果回写（2026-12-11：抖音/小红书发布成功也要进 publish_events，/publish 才说真话）
  app.post("/api/publish-events", async (c: any) => {
    const b = await c.req.json();
    if (!b.slug || !b.platform) return c.json({ ok: false, error: "slug/platform required" }, 400);
    const day = b.day || new Date().toISOString().slice(0, 10);
    const id = b.id || `ev-${b.slug}-${day}-${b.platform}`;
    const now = b.at || new Date().toISOString();
    q((db) => db.prepare(
      `INSERT OR REPLACE INTO publish_events (id, platform, day, started_at, finished_at, title, status, error, url, attempt)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(id, b.platform, day, b.started_at || now, b.finished_at || now, b.title || "", b.status || "success", b.error || null, b.url || null, b.attempt || 1));
    return c.json({ ok: true, id });
  });

  app.get("/api/keepalive", (c: any) => {
    try {
      const raw = getMeta("platform_keepalive");
      return c.json({ ok: true, ...(raw ? JSON.parse(raw) : {}) });
    } catch { return c.json({ ok: false }); }
  });
  app.post("/api/keepalive", async (c: any) => {
    const body = await c.req.json();
    setMeta("platform_keepalive", JSON.stringify(body));
    return c.json({ ok: true });
  });

  // 静态音频常被当成 octet-stream，浏览器不内联播放；这里补正确的 Content-Type
  app.use("/videos/*", async (c: any, next: any) => {
    await next();
    const path = c.req.path || "";
    if (c.res && path.endsWith(".wav") && (c.res.headers.get("content-type") || "").includes("octet-stream")) {
      c.res.headers.set("content-type", "audio/wav");
    }
  });
  app.get("/api/channel-stats", (c: any) =>
    c.json(listChannelStats(Number(c.req.query("days") || 7), Number(c.req.query("limit") || 60))));
  app.get("/api/retention/:id", (c: any) => c.json(getRetention(c.req.param("id"))));

  app.get("/api/daily-reviews", (c: any) =>
    c.json({ items: listReviews(Number(c.req.query("days") || 30)) }));
  app.post("/api/daily-reviews", async (c: any) => c.json(upsertReview(await c.req.json())));

  app.get("/api/cost", (c: any) =>
    c.json(listCost(
      c.req.query("from") || null,
      c.req.query("to") || null,
      Number(c.req.query("limit") || 1000),
      c.req.query("include_voided") === "true",
    )));
  app.post("/api/cost", async (c: any) => {
    try {
      return c.json(addCost(await c.req.json()));
    } catch (e: any) {
      return c.json({ error: String(e?.message || e) }, 400);
    }
  });
  app.post("/api/cost/void", async (c: any) => {
    try {
      return c.json(voidCost(await c.req.json()));
    } catch (e: any) {
      return c.json({ error: String(e?.message || e) }, 400);
    }
  });

  // GPU 利用率：Pi 每分钟 ssh 算力面跑 nvidia-smi → POST 这里；页面按天聚合
  app.get("/api/gpu/daily", (c: any) =>
    c.json(listGpuDaily(Number(c.req.query("days") || 30))));
  // 横轴 24 小时 × 纵轴利用率区间（10 档）的分布表（保留，折线已改看单日）
  app.get("/api/gpu/hourly", (c: any) =>
    c.json(listGpuHourly(Number(c.req.query("days") || 7))));
  // 某一天的 10 分钟 checkpoint 曲线
  app.get("/api/gpu/day", (c: any) =>
    c.json(listGpuDayCurve(String(c.req.query("day") || ""))));
  app.post("/api/gpu/sample", async (c: any) => {
    try {
      return c.json(addGpuSample(await c.req.json()));
    } catch (e: any) {
      return c.json({ error: String(e?.message || e) }, 400);
    }
  });

  // API 平台余额：看门狗每天推一次，页面「平台余额」卡读这里
  app.get("/api/balances", (c: any) =>
    c.json(listBalances(Number(c.req.query("days") || 10))));
  app.post("/api/balances", async (c: any) => {
    try {
      return c.json(recordBalances(await c.req.json()));
    } catch (e: any) {
      return c.json({ error: String(e?.message || e) }, 400);
    }
  });

  // 三平台粉丝快照（2026-12-13：小红书/抖音从创作者后台读，Mac 上每天 05:20 推上来）
  app.get("/api/platform-fans", (c: any) => {
    try {
      const raw = getMeta("platform_fans");
      return c.json({ ok: true, ...(raw ? JSON.parse(raw) : {}) });
    } catch { return c.json({ ok: false }); }
  });
  app.post("/api/platform-fans", async (c: any) => {
    const body = await c.req.json();
    setMeta("platform_fans", JSON.stringify(body));
    return c.json({ ok: true });
  });

  // 粉丝：最新 + 历史 + 来源
  app.get("/api/fans", (c: any) =>
    c.json(q((db: any) => {
      const latest = db.prepare(
        "SELECT captured_at, followers FROM snapshots WHERE platform_id='channels' AND followers IS NOT NULL ORDER BY captured_at DESC LIMIT 1"
      ).get();
      const history = db.prepare(
        "SELECT captured_at, followers FROM snapshots WHERE platform_id='channels' AND followers IS NOT NULL ORDER BY captured_at DESC LIMIT 60"
      ).all();
      let sources: any[] = [];
      try {
        sources = db.prepare(
          "SELECT source, total FROM fan_sources WHERE day = (SELECT MAX(day) FROM fan_sources) ORDER BY total DESC"
        ).all();
      } catch {}
      let pf: any = {};
      try {
        const raw = getMeta("platform_fans");
        if (raw) pf = JSON.parse(raw);
      } catch {}
      const pick = (k: string) => (pf?.[k]?.followers ?? null);
      return { latest: latest || null, history: history.reverse(), sources,
               xiaohongshu_followers: pick("xiaohongshu"), douyin_followers: pick("douyin"),
               platform_fans: pf };
    })));

  // 记分卡（2026-12-13 鸣总点名）：POST 覆盖同日，GET 最近 N 天
  app.post("/api/scoreboard", async (c: any) => {
    const b = await c.req.json();
    if (!b || !b.label) return c.json({ error: "label required" }, 400);
    q((db: any) => {
      db.exec(`CREATE TABLE IF NOT EXISTS scoreboard (label TEXT PRIMARY KEY, generated_at TEXT, payload TEXT)`);
      db.prepare("INSERT OR REPLACE INTO scoreboard (label, generated_at, payload) VALUES (?,?,?)")
        .run(String(b.label), String(b.generated_at || new Date().toISOString()), JSON.stringify(b));
    });
    return c.json({ ok: true, label: b.label });
  });
  app.get("/api/scoreboard", (c: any) => {
    const limit = Math.min(Number(c.req.query("limit") || 30), 120);
    const items = q((db: any) => {
      db.exec(`CREATE TABLE IF NOT EXISTS scoreboard (label TEXT PRIMARY KEY, generated_at TEXT, payload TEXT)`);
      return db.prepare("SELECT payload FROM scoreboard ORDER BY label DESC LIMIT ?").all(limit) as any[];
    }).map((r: any) => { try { return JSON.parse(r.payload); } catch { return null; } }).filter(Boolean);
    return c.json({ items });
  });

  app.get("/api/health-custom", (c: any) => c.json({ ok: true, custom: true }));

  // ---- 资产审查（按故事线）----
  app.get("/api/assets/lines", (c: any) => c.json({ lines: listLines() }));
  app.get("/api/assets", (c: any) => c.json(listAssets(c.req.query("line") || "popo")));
  app.get("/api/assets/selected/:line", (c: any) => c.json(selectionsFor(c.req.param("line"))));
  app.post("/api/assets/select", async (c: any) => {
    try { return c.json(selectOption(...(({ line, category, slug, opt_key }: any) => [line, category, slug, opt_key || null])(await c.req.json()))); }
    catch (e: any) { return c.json({ error: String(e?.message || e) }, 400); }
  });
  app.post("/api/assets/option", async (c: any) => {
    try { const b = await c.req.json(); return c.json(addOption(b.line, b.category, b.slug, b.opt_key, b.url, b.note)); }
    catch (e: any) { return c.json({ error: String(e?.message || e) }, 400); }
  });
  app.post("/api/assets/request", async (c: any) => {
    try { const b = await c.req.json(); return c.json(addRequest(b.line, b.category, b.slug, b.note)); }
    catch (e: any) { return c.json({ error: String(e?.message || e) }, 400); }
  });
  app.post("/api/assets/prune", async (c: any) => {
    let keep: string[] | undefined;
    try { const b = await c.req.json(); if (Array.isArray(b?.keep) && b.keep.length) keep = b.keep; } catch {}
    return c.json(pruneOptions(keep));
  });
  app.post("/api/assets/item/delete", async (c: any) => {
    const b = await c.req.json();
    return c.json(deleteItem(b.line, b.category, b.slug));
  });
  app.post("/api/assets/option/delete", async (c: any) => {
    const b = await c.req.json();
    return c.json(deleteOption(b.line, b.category, b.slug, b.opt_key));
  });
  app.get("/api/assets/requests", (c: any) => c.json({ items: listRequests(c.req.query("status") || "open") }));
  app.post("/api/assets/request/resolve", async (c: any) => {
    const b = await c.req.json(); return c.json(resolveRequest(Number(b.id)));
  });
}
