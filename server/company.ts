import { q } from "./db.ts";

db0();
function db0() {
  // 延迟到模块加载后建表，避免循环依赖
}

export type CompanyRow = {
  id: number; day: string; slug: string; type: string; title: string;
  platforms: string | null; status: string; published_at: string | null;
  views: number; likes: number; shares: number; comments: number;
  video_path: string | null; note: string | null;
  made_by: string | null;   // 制作平台：local | volc
  prod_started_at: string | null;  // 制作开始（ISO）
  prod_span_s: number | null;      // 制作耗时（秒）
  created_at: string; updated_at: string;
};

export function initCompany() {
  q((db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS company_videos (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        day          TEXT NOT NULL,
        slug         TEXT NOT NULL UNIQUE,
        type         TEXT NOT NULL,
        title        TEXT NOT NULL,
        platforms    TEXT,
        status       TEXT NOT NULL DEFAULT 'draft',
        published_at TEXT,
        views        INTEGER DEFAULT 0,
        likes        INTEGER DEFAULT 0,
        shares       INTEGER DEFAULT 0,
        comments     INTEGER DEFAULT 0,
        video_path   TEXT,
        note         TEXT,
        made_by      TEXT,
        prod_started_at TEXT,
        prod_span_s  INTEGER,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_company_day ON company_videos(day, created_at DESC);
    `);
    // 老库补列（幂等）：制作平台 local | volc
    try { db.exec("ALTER TABLE company_videos ADD COLUMN made_by TEXT"); } catch { /* 已存在 */ }
    try { db.exec("ALTER TABLE company_videos ADD COLUMN prod_started_at TEXT"); } catch { /* 已存在 */ }
    try { db.exec("ALTER TABLE company_videos ADD COLUMN prod_span_s INTEGER"); } catch { /* 已存在 */ }
    return null;
  });
}

export function listCompany(day?: string) {
  initCompany();
  return q((db) => {
    const rows = (day
      ? db.prepare("SELECT * FROM company_videos WHERE day=? ORDER BY created_at DESC").all(day)
      : db.prepare("SELECT * FROM company_videos ORDER BY day DESC, created_at DESC LIMIT 300").all()) as CompanyRow[];
    const days = db.prepare("SELECT day, COUNT(*) AS n, SUM(views) AS views, SUM(likes) AS likes, SUM(shares) AS shares FROM company_videos GROUP BY day ORDER BY day DESC LIMIT 60").all() as any[];
    const totals = db.prepare("SELECT COUNT(*) AS n, SUM(views) AS views, SUM(likes) AS likes, SUM(shares) AS shares FROM company_videos").get() as any;
    // 2026-12-13：platforms 存的是 JSON 字符串，API 层统一解析成数组，消费方不用再自己 parse
    const items = rows.map((r: any) => {
      let plats: any = r.platforms;
      if (typeof plats === "string") {
        try { plats = JSON.parse(plats); } catch { plats = []; }
      }
      return { ...r, platforms: Array.isArray(plats) ? plats : [] };
    });
    return { days, items, totals };
  });
}

export function upsertCompany(input: any) {
  initCompany();
  const now = new Date().toISOString();
  return q((db) => {
    const existing = db.prepare("SELECT id FROM company_videos WHERE slug=?").get(input.slug) as any;
    if (existing) {
      db.prepare(`UPDATE company_videos SET
        day=?, type=?, title=?, platforms=?, status=?, published_at=?,
        views=?, likes=?, shares=?, comments=?, video_path=?, note=?, updated_at=?
        WHERE slug=?`).run(
        input.day, input.type, input.title, JSON.stringify(input.platforms ?? []),
        input.status ?? "draft", input.published_at ?? null,
        input.views ?? 0, input.likes ?? 0, input.shares ?? 0, input.comments ?? 0,
        input.video_path ?? null, input.note ?? null, now, input.slug);
    } else {
      db.prepare(`INSERT INTO company_videos
        (day,slug,type,title,platforms,status,published_at,views,likes,shares,comments,video_path,note,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        input.day, input.slug, input.type, input.title, JSON.stringify(input.platforms ?? []),
        input.status ?? "draft", input.published_at ?? null,
        input.views ?? 0, input.likes ?? 0, input.shares ?? 0, input.comments ?? 0,
        input.video_path ?? null, input.note ?? null, now, now);
    }
    return db.prepare("SELECT * FROM company_videos WHERE slug=?").get(input.slug) as any;
  });
}

export function patchCompany(slug: string, fields: any) {
  initCompany();
  const now = new Date().toISOString();
  const allowed = ["status","published_at","views","likes","shares","comments","note","platforms","cost","cover","url","video_path","video_id","completion_rate","avg_view_s","recommends","follows","publish_method","variant","versions_json","selection_json","made_by","prod_started_at","prod_span_s"];
  return q((db) => {
    const sets: string[] = []; const args: any[] = [];
    for (const k of allowed) {
      if (fields[k] !== undefined) {
        sets.push(`${k}=?`);
        args.push(k === "platforms" ? JSON.stringify(fields[k]) : fields[k]);
      }
    }
    if (!sets.length) return null;
    sets.push("updated_at=?"); args.push(now); args.push(slug);
    db.prepare(`UPDATE company_videos SET ${sets.join(",")} WHERE slug=?`).run(...args);
    return db.prepare("SELECT * FROM company_videos WHERE slug=?").get(slug) as any;
  });
}
