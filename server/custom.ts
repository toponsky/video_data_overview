/**
 * 自定义路由集中注册。
 * 只需在 index.ts 里有一行：registerCustom(app);
 * 丢了就跑 scripts/ensure_routes.py 补回来。
 */
import { q } from "./db.ts";
import { listChannelStats, getRetention } from "./videoStats.ts";
import { listReviews, upsertReview } from "./reviews.ts";
import { listCost, addCost, voidCost } from "./cost.ts";
import { listBalances, recordBalances } from "./balances.ts";

export function registerCustom(app: any) {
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
      return { latest: latest || null, history: history.reverse(), sources };
    })));

  app.get("/api/health-custom", (c: any) => c.json({ ok: true, custom: true }));
}
