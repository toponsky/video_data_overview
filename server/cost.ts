import { q } from "./db.ts";

export type CostRow = {
  id: number; ts: string; day: string; category: string; item: string;
  amount_cny: number; detail: string | null; source: string | null; created_at: string;
};

export function listCost(from?: string, to?: string, limit = 1000) {
  return q((db) => {
    const where: string[] = []; const args: any[] = [];
    if (from) { where.push("day >= ?"); args.push(from); }
    if (to) { where.push("day <= ?"); args.push(to); }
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
  return q((db) => {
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
    db.prepare(`INSERT INTO cost_ledger (ts,day,category,item,amount_cny,detail,source,created_at)
                VALUES (?,?,?,?,?,?,?,?)`).run(
      ts, day, category, item, amount, detail, source, now);
    return db.prepare("SELECT * FROM cost_ledger ORDER BY id DESC LIMIT 1").get() as any;
  });
}
