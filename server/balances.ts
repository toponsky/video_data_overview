import { q } from "./db.ts";

export type BalanceRow = {
  id: number; ts: string; day: string; service: string;
  balance: number | null; currency: string | null; state: string | null;
  detail: string | null; created_at: string;
};

let schemaReady = false;

/** 幂等建表：API 余额快照（看门狗每天推一次）。 */
function ensureSchema(db: any) {
  if (schemaReady) return;
  db.exec(`CREATE TABLE IF NOT EXISTS api_balances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    service TEXT NOT NULL,
    balance REAL,
    currency TEXT,
    state TEXT,
    detail TEXT,
    created_at TEXT
  )`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_api_balances_service ON api_balances(service, id)`);
  schemaReady = true;
}

/**
 * 写入一批余额快照。input: { items: [{service,balance,currency,state,detail}], ts? }
 * 火山 / tikhub 拿不到数字，balance 传 null，靠 state 表示「正常 / 欠费」。
 */
export function recordBalances(input: any) {
  const now = new Date().toISOString();
  const ts = input?.ts || now;
  const day = input?.day || ts.slice(0, 10);
  const items: any[] = Array.isArray(input?.items) ? input.items : [];
  if (!items.length) throw new Error("recordBalances 需要 items 数组");
  return q((db) => {
    ensureSchema(db);
    const stmt = db.prepare(
      `INSERT INTO api_balances (ts,day,service,balance,currency,state,detail,created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    );
    let n = 0;
    for (const it of items) {
      if (!it?.service) continue;
      stmt.run(ts, day, String(it.service),
        it.balance == null ? null : Number(it.balance),
        it.currency || null, it.state || null, it.detail || null, now);
      n++;
    }
    return { ok: true, n, day };
  });
}

/**
 * 最新余额（每家一条）+ 今日消耗（= 上一个快照余额 − 最新余额，负数按 0 处理并标 topup）。
 * 只取最近 10 天，够算日差。
 */
export function listBalances(days = 10) {
  return q((db) => {
    ensureSchema(db);
    const rows = db.prepare(
      `SELECT * FROM api_balances ORDER BY id DESC LIMIT ?`
    ).all(days * 20) as BalanceRow[];

    const byService: Record<string, BalanceRow[]> = {};
    for (const r of rows) (byService[r.service] ||= []).push(r);

    const items = Object.entries(byService).map(([service, list]) => {
      // list 已按 id 倒序
      const latest = list[0];
      const today = latest.day;
      const todayFirst = [...list].reverse().find((r) => r.day === today) || latest;
      const before = list.find((r) => r.day < today) || null;
      let spend: number | null = null;
      let topup = false;
      if (before && before.balance != null && todayFirst.balance != null) {
        const delta = Number(before.balance) - Number(todayFirst.balance);
        // todayFirst 和 latest 之间的差也要算：同一天内多次快照
        const intraday = todayFirst.id !== latest.id && todayFirst.balance != null && latest.balance != null
          ? Number(todayFirst.balance) - Number(latest.balance) : 0;
        const total = delta + intraday;
        if (total < 0) { topup = true; spend = 0; }
        else spend = +total.toFixed(4);
      }
      return {
        service, balance: latest.balance, currency: latest.currency,
        state: latest.state, detail: latest.detail, day: latest.day,
        checked_at: latest.ts, prev_balance: before?.balance ?? null, spend_today: spend, topup,
      };
    });
    const order = ["rnote", "deepseek", "volc", "runninghub", "tikhub"];
    items.sort((a, b) => order.indexOf(a.service) - order.indexOf(b.service));
    return { checked_at: items[0]?.checked_at ?? null, items };
  });
}
