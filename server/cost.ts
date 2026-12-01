import { q } from "./db.ts";

export type CostRow = {
  id: number; ts: string; day: string; category: string; item: string;
  amount_cny: number; detail: string | null; source: string | null; created_at: string;
  voided: number;
};

/**
 * 不再计入成本台账的类目。2026-12-01 Owner 决定：网费（宽带 450 元/月）不再记账。
 * 历史行保留在库里，标 voided=1，不进任何合计。
 */
const EXCLUDED_CATEGORIES = new Set(["network"]);

let schemaReady = false;

/** 幂等补列：cost_ledger 最早是手工建的，voided 之后才加。 */
function ensureSchema(db: any) {
  if (schemaReady) return;
  db.exec(`CREATE TABLE IF NOT EXISTS cost_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    category TEXT,
    item TEXT,
    amount_cny REAL NOT NULL DEFAULT 0,
    detail TEXT,
    source TEXT,
    created_at TEXT,
    voided INTEGER NOT NULL DEFAULT 0
  )`);
  const cols = db.prepare("PRAGMA table_info(cost_ledger)").all() as any[];
  if (!cols.some((c) => c.name === "voided")) {
    db.exec("ALTER TABLE cost_ledger ADD COLUMN voided INTEGER NOT NULL DEFAULT 0");
  }
  schemaReady = true;
}

export function listCost(from?: string, to?: string, limit = 1000, includeVoided = false) {
  return q((db) => {
    ensureSchema(db);
    const where: string[] = []; const args: any[] = [];
    if (from) { where.push("day >= ?"); args.push(from); }
    if (to) { where.push("day <= ?"); args.push(to); }
    if (!includeVoided) where.push("COALESCE(voided,0) = 0");
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const items = db.prepare(`SELECT * FROM cost_ledger ${w} ORDER BY ts DESC LIMIT ?`).all(...args, limit) as CostRow[];
    const byDay = db.prepare(`SELECT day, SUM(amount_cny) AS total, COUNT(*) AS n FROM cost_ledger ${w} GROUP BY day ORDER BY day DESC LIMIT 400`).all(...args) as any[];
    const byCat = db.prepare(`SELECT category, SUM(amount_cny) AS total FROM cost_ledger ${w} GROUP BY category`).all(...args) as any[];
    const totals = db.prepare(`SELECT SUM(amount_cny) AS total, COUNT(*) AS n FROM cost_ledger ${w}`).get(...args) as any;
    return { items, by_day: byDay, by_category: byCat, totals };
  });
}

/**
 * 记一笔成本。
 * input.upsert === true 时：同一天（day）+ 同一 item + source='estimate' 的那一行会被覆盖，
 * 不再追加 —— LLM 用量一天里会一直涨，若只插不覆盖，当天成本会永远停在第一次统计的值。
 * 默认仍是纯插入，避免影响其它调用方。
 * 网费（network）已停记：直接报错，让还带着旧逻辑的脚本立刻暴露，而不是悄悄记账。
 */
export function addCost(input: any) {
  const now = new Date().toISOString();
  const ts = input.ts || now;
  const day = input.day || ts.slice(0, 10);
  const category = input.category || "other";
  const item = input.item || "";
  const amount = Number(input.amount_cny || 0);
  const detail = input.detail || null;
  const source = input.source || "estimate";
  if (EXCLUDED_CATEGORIES.has(category)) {
    throw new Error(`${category} 类目已停记（2026-12-01 起网费不计入成本台账）`);
  }
  return q((db) => {
    ensureSchema(db);
    if (input.upsert === true) {
      const hit = db.prepare(
        `SELECT id FROM cost_ledger WHERE day=? AND item=? AND source=? ORDER BY id DESC LIMIT 1`
      ).get(day, item, source) as any;
      if (hit) {
        db.prepare(`UPDATE cost_ledger SET ts=?, category=?, amount_cny=?, detail=? WHERE id=?`)
          .run(ts, category, amount, detail, hit.id);
        return db.prepare("SELECT * FROM cost_ledger WHERE id=?").get(hit.id) as any;
      }
    }
    db.prepare(`INSERT INTO cost_ledger (ts,day,category,item,amount_cny,detail,source,created_at,voided)
                VALUES (?,?,?,?,?,?,?,?,0)`).run(
      ts, day, category, item, amount, detail, source, now);
    return db.prepare("SELECT * FROM cost_ledger ORDER BY id DESC LIMIT 1").get() as any;
  });
}

/**
 * 作废成本行（软删除，保留原始记录）。不传条件时作废指定类目。
 * 例：{ category: "network" } 或 { ids: [1,2,3] }。
 */
export function voidCost(input: any) {
  const ids: number[] = Array.isArray(input?.ids) ? input.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  const category: string | undefined = input?.category;
  if (!ids.length && !category) throw new Error("voidCost 需要 ids 或 category");
  return q((db) => {
    ensureSchema(db);
    if (ids.length) {
      const stmt = db.prepare("UPDATE cost_ledger SET voided=1 WHERE id=? AND COALESCE(voided,0)=0");
      let n = 0;
      for (const id of ids) n += Number(stmt.run(id).changes || 0);
      return { ok: true, voided: n };
    }
    const r = db.prepare("UPDATE cost_ledger SET voided=1 WHERE category=? AND COALESCE(voided,0)=0").run(category);
    return { ok: true, voided: Number(r.changes || 0) };
  });
}
