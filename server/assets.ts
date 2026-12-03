/**
 * 资产审查（按故事线）：每行一个 asset，行内是该 asset 的候选，最后一列是 Owner 的选择。
 * 生产只读 asset_selections，读不到就停工并在 email 里给选择页链接。
 */
import { q } from "./db.ts";

const run = (sql: string, params: any[] = []) => q((db: any) => db.prepare(sql).run(...params));
const all = (sql: string, params: any[] = []) => q((db: any) => db.prepare(sql).all(...params));

function ensure() {
  run(`CREATE TABLE IF NOT EXISTS asset_items(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      line TEXT NOT NULL, category TEXT NOT NULL, slug TEXT NOT NULL,
      label TEXT, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(line, category, slug))`);
  run(`CREATE TABLE IF NOT EXISTS asset_options(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL, opt_key TEXT NOT NULL, url TEXT NOT NULL,
      note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(item_id, opt_key))`);
  run(`CREATE TABLE IF NOT EXISTS asset_selections(
      item_id INTEGER PRIMARY KEY, opt_key TEXT NOT NULL, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  try { run(`ALTER TABLE asset_items ADD COLUMN asset_id TEXT`); } catch {}
  try { run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_id ON asset_items(asset_id)`); } catch {}
  run(`UPDATE asset_items SET asset_id = line || '.' || category || '.' || slug WHERE asset_id IS NULL`);
  run(`CREATE TABLE IF NOT EXISTS asset_requests(
      id INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, category TEXT NOT NULL,
      slug TEXT NOT NULL, note TEXT, status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT)`);
}

export function listLines() {
  ensure();
  const lines = all(`SELECT line, COUNT(*) n FROM asset_items GROUP BY line ORDER BY line`) as any[];
  const reqs = all(`SELECT line, COUNT(*) n FROM asset_requests WHERE status='open' GROUP BY line`) as any[];
  const miss = all(`SELECT ai.line, COUNT(*) n FROM asset_items ai
                  LEFT JOIN asset_selections s ON s.item_id=ai.id
                  WHERE s.item_id IS NULL GROUP BY ai.line`) as any[];
  const rm = Object.fromEntries(reqs.map((r: any) => [r.line, r.n]));
  const mm = Object.fromEntries(miss.map((r: any) => [r.line, r.n]));
  return lines.map((l: any) => ({ line: l.line, items: l.n, open_requests: rm[l.line] || 0, unselected: mm[l.line] || 0 }));
}

export function listAssets(line: string) {
  ensure();
  const items = all(`SELECT id,asset_id,line,category,slug,label,note FROM asset_items WHERE line=? ORDER BY category, slug`, [line]) as any[];
  const out: any[] = [];
  for (const it of items) {
    const opts = all(`SELECT opt_key,url,note FROM asset_options WHERE item_id=? ORDER BY opt_key`, [it.id]) as any[];
    const sel = (all(`SELECT opt_key,updated_at FROM asset_selections WHERE item_id=?`, [it.id]) as any[])[0] || null;
    out.push({ ...it, options: opts, selected: sel?.opt_key || null, selected_at: sel?.updated_at || null });
  }
  const requests = all(`SELECT id,line,category,slug,note,status,created_at FROM asset_requests WHERE line=? AND status='open' ORDER BY id`, [line]) as any[];
  return { line, items: out, requests };
}

export function upsertItem(line: string, category: string, slug: string, label?: string, note?: string) {
  ensure();
  const aid = `${line}.${category}.${slug}`;
  run(`INSERT INTO asset_items(line,category,slug,label,note,asset_id) VALUES(?,?,?,?,?,?)
     ON CONFLICT(line,category,slug) DO UPDATE SET label=excluded.label, note=excluded.note, asset_id=excluded.asset_id`,
    [line, category, slug, label || slug, note || null, aid]);
  return (all(`SELECT id FROM asset_items WHERE line=? AND category=? AND slug=?`, [line, category, slug]) as any[])[0];
}

export function addOption(line: string, category: string, slug: string, optKey: string, url: string, note?: string) {
  const it = upsertItem(line, category, slug, slug, null);
  ensure();
  run(`INSERT INTO asset_options(item_id,opt_key,url,note) VALUES(?,?,?,?)
     ON CONFLICT(item_id,opt_key) DO UPDATE SET url=excluded.url, note=excluded.note`,
    [it.id, optKey, url, note || null]);
  return { ok: true, item_id: it.id, opt_key: optKey };
}

export function selectOption(line: string, category: string, slug: string, optKey: string | null) {
  ensure();
  const it = (all(`SELECT id FROM asset_items WHERE line=? AND category=? AND slug=?`, [line, category, slug]) as any[])[0];
  if (!it) throw new Error("asset_not_found");
  if (!optKey) {
    run(`DELETE FROM asset_selections WHERE item_id=?`, [it.id]);
    return { ok: true, cleared: true };
  }
  const opt = (all(`SELECT 1 FROM asset_options WHERE item_id=? AND opt_key=?`, [it.id, optKey]) as any[])[0];
  if (!opt) throw new Error("option_not_found");
  run(`INSERT INTO asset_selections(item_id,opt_key,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
     ON CONFLICT(item_id) DO UPDATE SET opt_key=excluded.opt_key, updated_at=CURRENT_TIMESTAMP`, [it.id, optKey]);
  return { ok: true, line, category, slug, opt_key: optKey };
}

export function addRequest(line: string, category: string, slug: string, note?: string) {
  ensure();
  const dup = (all(`SELECT id FROM asset_requests WHERE line=? AND category=? AND slug=? AND status='open'`, [line, category, slug]) as any[])[0];
  if (dup) return { ok: true, id: dup.id, dedup: true };
  run(`INSERT INTO asset_requests(line,category,slug,note) VALUES(?,?,?,?)`, [line, category, slug, note || null]);
  return { ok: true };
}

export function listRequests(status = "open") {
  ensure();
  return all(`SELECT * FROM asset_requests WHERE status=? ORDER BY id DESC LIMIT 200`, [status]) as any[];
}

export function resolveRequest(id: number) {
  ensure();
  run(`UPDATE asset_requests SET status='done', resolved_at=CURRENT_TIMESTAMP WHERE id=?`, [id]);
  return { ok: true };
}

/** 生产用：返回这条线全部已选资产 { "characters/mother": "v1", ... } */
export function selectionsFor(line: string) {
  ensure();
  const rows = all(`SELECT ai.asset_id, ai.category, ai.slug, s.opt_key, o.url
                  FROM asset_items ai JOIN asset_selections s ON s.item_id=ai.id
                  JOIN asset_options o ON o.item_id=ai.id AND o.opt_key=s.opt_key
                  WHERE ai.line=?`, [line]) as any[];
  const map: Record<string, any> = {};
  for (const r of rows) map[`${r.category}/${r.slug}`] = { opt: r.opt_key, url: r.url };
  return map;
}

/** 每个资产只保留指定的 opt_key（默认 v1..v5），其余删除。 */
export function pruneOptions(keep: string[] = ["v1","v2","v3","v4","v5"]) {
  ensure();
  const items = all(`SELECT id FROM asset_items`) as any[];
  let removed = 0;
  for (const it of items) {
    const opts = all(`SELECT opt_key FROM asset_options WHERE item_id=? ORDER BY opt_key`, [it.id]) as any[];
    // 精确匹配 keep；若某版本有多个（如 v2_1），保留字典序第一个
    const chosen = new Map<string,string>();
    for (const o of opts) {
      const k = o.opt_key as string;
      const base = keep.find(v => k === v || k.startsWith(v + "_") || k.startsWith(v + "-"));
      if (!base) { run(`DELETE FROM asset_options WHERE item_id=? AND opt_key=?`, [it.id, k]); removed++; continue; }
      if (!chosen.has(base)) chosen.set(base, k);
      else { run(`DELETE FROM asset_options WHERE item_id=? AND opt_key=?`, [it.id, k]); removed++; }
    }
  }
  return { ok: true, removed };
}

export function deleteOption(line: string, category: string, slug: string, optKey: string) {
  ensure();
  const it = (all(`SELECT id FROM asset_items WHERE line=? AND category=? AND slug=?`, [line, category, slug]) as any[])[0];
  if (!it) return { ok: false, error: "asset_not_found" };
  run(`DELETE FROM asset_options WHERE item_id=? AND opt_key=?`, [it.id, optKey]);
  run(`DELETE FROM asset_selections WHERE item_id=? AND opt_key=?`, [it.id, optKey]);
  return { ok: true };
}

export function deleteItem(line: string, category: string, slug: string) {
  ensure();
  const it = (all(`SELECT id FROM asset_items WHERE line=? AND category=? AND slug=?`, [line, category, slug]) as any[])[0];
  if (!it) return { ok: false, error: "asset_not_found" };
  run(`DELETE FROM asset_options WHERE item_id=?`, [it.id]);
  run(`DELETE FROM asset_selections WHERE item_id=?`, [it.id]);
  run(`DELETE FROM asset_items WHERE id=?`, [it.id]);
  return { ok: true };
}
