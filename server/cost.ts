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

export function addCost(input: any) {
  const now = new Date().toISOString();
  const ts = input.ts || now;
  const day = input.day || ts.slice(0, 10);
  return q((db) => {
    db.prepare(`INSERT INTO cost_ledger (ts,day,category,item,amount_cny,detail,source,created_at)
                VALUES (?,?,?,?,?,?,?,?)`).run(
      ts, day, input.category || "other", input.item || "", Number(input.amount_cny || 0),
      input.detail || null, input.source || "estimate", now);
    return db.prepare("SELECT * FROM cost_ledger ORDER BY id DESC LIMIT 1").get() as any;
  });
}
