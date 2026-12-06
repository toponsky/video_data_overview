import { q } from "./db.ts";

/**
 * GPU 利用率采样（2026-12-06 上线）。
 *
 * 算力面（192.168.178.104 的 RTX 5090）没有暴露计算利用率的接口：
 * ComfyUI 的 /system_stats 只有显存，nvidia-smi 只有本机。所以由 Pi 每分钟
 * ssh 过去跑一次 nvidia-smi（scripts/gpu_sample.py），落进 gpu_samples。
 * /company 的「GPU 利用率」卡按天聚合最近 30 天。
 *
 * 原始采样留 60 天（每分钟一条 ≈ 8.6 万行，Pi 上没压力），更早的自动删。
 */

const KEEP_DAYS = 60;

let schemaReady = false;

function ensureSchema(db: any) {
  if (schemaReady) return;
  db.exec(`CREATE TABLE IF NOT EXISTS gpu_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    gpu TEXT,
    util_pct REAL NOT NULL DEFAULT 0,
    mem_used_mb INTEGER,
    mem_total_mb INTEGER,
    created_at TEXT
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_gpu_samples_day ON gpu_samples(day, id)`);
  schemaReady = true;
}

/**
 * 写入一次采样。input: { ts?, day?, items: [{gpu, util_pct, mem_used_mb, mem_total_mb}] }
 * 也接受单条对象（不分 items）。util_pct 不在 0–100 的行直接跳过，避免脏数据进均值。
 * day 由调用方按 Europe/Dublin 传（和成本台账的「天」对齐）；没传就取 ts 前 10 位。
 */
export function addGpuSample(input: any) {
  const now = new Date().toISOString();
  const list: any[] = Array.isArray(input?.items) ? input.items : [input];
  if (!list.length) throw new Error("addGpuSample 需要 items 数组或单条采样");
  return q((db) => {
    ensureSchema(db);
    const stmt = db.prepare(
      `INSERT INTO gpu_samples (ts, day, gpu, util_pct, mem_used_mb, mem_total_mb, created_at)
       VALUES (?,?,?,?,?,?,?)`
    );
    let n = 0;
    for (const it of list) {
      const util = Number(it?.util_pct);
      if (!Number.isFinite(util) || util < 0 || util > 100) continue;
      const ts = String(it?.ts || input?.ts || now);
      const day = String(it?.day || input?.day || ts.slice(0, 10));
      const used = Number(it?.mem_used_mb);
      const total = Number(it?.mem_total_mb);
      stmt.run(ts, day, it?.gpu ? String(it.gpu) : null, util,
        Number.isFinite(used) ? Math.round(used) : null,
        Number.isFinite(total) ? Math.round(total) : null, now);
      n++;
    }
    db.prepare(`DELETE FROM gpu_samples WHERE day < date('now', ?)`).run(`-${KEEP_DAYS} day`);
    return { ok: true, n };
  });
}

/**
 * 按天聚合（新→旧，再反转成旧→新给表格用）。
 * avg_util 是当天的算术平均（每 60 秒一条，等权）；max_util 是峰值。
 * 采样数 n 用来判断这一天有没有断档（挂满一天 ≈ 1440）。
 */
export function listGpuDaily(days = 30) {
  const limit = Math.max(1, Math.min(180, Number(days) || 30));
  return q((db) => {
    ensureSchema(db);
    const rows = db.prepare(`
      SELECT day,
             COUNT(*) AS n,
             ROUND(AVG(util_pct), 1) AS avg_util,
             MAX(util_pct) AS max_util,
             MAX(mem_used_mb) AS max_mem_used_mb,
             MAX(mem_total_mb) AS mem_total_mb,
             MIN(ts) AS first_ts,
             MAX(ts) AS last_ts
        FROM gpu_samples
       GROUP BY day
       ORDER BY day DESC
       LIMIT ?`).all(limit) as any[];
    const last = db.prepare(
      `SELECT ts, gpu, util_pct, mem_used_mb, mem_total_mb
         FROM gpu_samples ORDER BY id DESC LIMIT 1`
    ).get();
    return { days: rows.reverse(), last: last || null };
  });
}

/**
 * 按「小时 × 利用率区间」聚合：横轴 24 小时，纵轴 0–10%…90–100% 共 10 档，
 * 格子 = 这一小时里落在这一档的采样占比（%）。用来回答「几点卡在什么档位」。
 * 最近 days 天（默认 7，最多 90）。没采到样的小时整列为 0，前端留白。
 */
export function listGpuHourly(days = 7) {
  const d = Math.max(1, Math.min(90, Number(days) || 7));
  return q((db) => {
    ensureSchema(db);
    const rows = db.prepare(`
      SELECT substr(ts, 12, 2) AS hh,
             CASE WHEN util_pct >= 100 THEN 9 ELSE CAST(util_pct / 10 AS INTEGER) END AS b,
             COUNT(*) AS n, SUM(util_pct) AS s
        FROM gpu_samples
       WHERE day >= date('now', ?)
       GROUP BY hh, b`).all(`-${d - 1} day`) as any[];

    const hourTotals = new Array(24).fill(0);
    const hourSum = new Array(24).fill(0);
    const grid: number[][] = Array.from({ length: 10 }, () => new Array(24).fill(0));
    for (const r of rows) {
      const hh = Number(r.hh);
      const b = Math.max(0, Math.min(9, Number(r.b)));
      const n = Number(r.n);
      if (!Number.isFinite(hh) || hh < 0 || hh > 23 || !Number.isFinite(n)) continue;
      grid[b][hh] += n;
      hourTotals[hh] += n;
      hourSum[hh] += Number(r.s) || 0;
    }
    return {
      days: d,
      samples: hourTotals.reduce((a: number, b: number) => a + b, 0),
      hour_totals: hourTotals,
      // 每个小时的平均利用率（没采样的小时为 null，折线断开）
      avg_by_hour: hourTotals.map((n, h) => (n ? +(hourSum[h] / n).toFixed(1) : null)),
      rows: grid.map((line, b) => ({
        b,
        hours: line.map((n, h) => (hourTotals[h] ? +(100 * n / hourTotals[h]).toFixed(1) : 0)),
      })),
    };
  });
}

/**
 * 某一天的 10 分钟 checkpoint 曲线：一天 144 格（00:00、00:10 … 23:50），
 * 每格 = 这 10 分钟里采样利用率的平均（没采到的格子为 null，前端断开）。
 * 和 /api/gpu/hourly 的区别：hourly 是同小时跨天平均（看作息），这个是看某一天的真实走势。
 */
export function listGpuDayCurve(day: string) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(day))
    ? day
    : new Date().toISOString().slice(0, 10);
  return q((db) => {
    ensureSchema(db);
    const rows = db.prepare(`
      SELECT CAST(substr(ts, 12, 2) AS INTEGER) * 6
             + CAST(substr(ts, 15, 2) AS INTEGER) / 10 AS slot,
             COUNT(*) AS n, SUM(util_pct) AS s
        FROM gpu_samples
       WHERE day = ?
       GROUP BY slot`).all(d) as any[];

    const totals = new Array(144).fill(0);
    const sums = new Array(144).fill(0);
    for (const r of rows) {
      const slot = Number(r.slot);
      if (!Number.isFinite(slot) || slot < 0 || slot > 143) continue;
      totals[slot] += Number(r.n) || 0;
      sums[slot] += Number(r.s) || 0;
    }
    const avg = totals.map((n, i) => (n ? +(sums[i] / n).toFixed(1) : null));
    const all = db.prepare(
      `SELECT COUNT(*) AS n, ROUND(AVG(util_pct),1) AS a, MAX(util_pct) AS m,
              MAX(mem_used_mb) AS mm
         FROM gpu_samples WHERE day = ?`
    ).get(d) as any;
    return {
      day: d,
      avg,
      totals,
      samples: Number(all?.n || 0),
      avg_util: all?.a ?? null,
      max_util: all?.m ?? null,
      max_mem_used_mb: all?.mm ?? null,
    };
  });
}
