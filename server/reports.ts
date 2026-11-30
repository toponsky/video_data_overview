import { db, q } from "./db.ts";

/* ---------------- 日报 / 长文报告 ---------------- */
db.exec(`
CREATE TABLE IF NOT EXISTS reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL,          -- comfyui-daily | ...
  slug         TEXT NOT NULL,          -- 同 kind 内唯一，通常为 2026-11-22
  title        TEXT NOT NULL,
  summary      TEXT,                   -- 一句话结论
  body_md      TEXT NOT NULL,
  tags         TEXT,                   -- JSON 数组
  published_at TEXT NOT NULL,          -- ISO8601，带时区，历史查询按它排序
  source       TEXT,                   -- agent | manual
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE(kind, slug)
);
CREATE INDEX IF NOT EXISTS idx_reports_kind_pub ON reports(kind, published_at DESC);
`);

export type ReportRow = {
  id: number; kind: string; slug: string; title: string; summary: string | null;
  tags: string | null; published_at: string; source: string | null;
  created_at: string; updated_at: string; body_md?: string; size?: number;
};

const parseTags = (raw: string | null | undefined): string[] => {
  try { return JSON.parse(raw || "[]"); } catch { return []; }
};

export function listReports(opts: {
  kind?: string; query?: string; from?: string; to?: string; limit?: number; offset?: number;
}) {
  const { kind, query, from, to } = opts;
  const limit = Math.min(Math.max(Number(opts.limit ?? 60), 1), 500);
  const offset = Math.max(Number(opts.offset ?? 0), 0);
  return q((conn) => {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (kind) { where.push("kind = ?"); args.push(kind); }
    if (query) {
      where.push("(title LIKE ? OR summary LIKE ? OR body_md LIKE ?)");
      const like = `%${query}%`;
      args.push(like, like, like);
    }
    if (from) { where.push("published_at >= ?"); args.push(from); }
    if (to) { where.push("published_at <= ?"); args.push(to); }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";

    const rows = conn.prepare(
      `SELECT id, kind, slug, title, summary, tags, published_at, source, created_at, updated_at,
              length(body_md) AS size
         FROM reports ${w}
        ORDER BY published_at DESC, id DESC
        LIMIT ? OFFSET ?`
    ).all(...args, limit, offset) as ReportRow[];

    const total = (conn.prepare(`SELECT COUNT(*) AS n FROM reports ${w}`).get(...args) as { n: number }).n;
    const kinds = conn.prepare(
      `SELECT kind, COUNT(*) AS n, MAX(published_at) AS last FROM reports GROUP BY kind ORDER BY last DESC`
    ).all() as { kind: string; n: number; last: string }[];

    return {
      total,
      kinds,
      items: rows.map((r) => ({ ...r, tags: parseTags(r.tags) })),
    };
  });
}

export function getReport(key: string) {
  return q((conn) => {
    const row = /^\d+$/.test(key)
      ? conn.prepare("SELECT * FROM reports WHERE id = ?").get(Number(key))
      : conn.prepare("SELECT * FROM reports WHERE slug = ? ORDER BY published_at DESC LIMIT 1").get(key);
    if (!row) return null;
    const r = row as ReportRow;
    const prev = conn.prepare(
      "SELECT slug, title, published_at FROM reports WHERE kind = ? AND published_at < ? ORDER BY published_at DESC LIMIT 1"
    ).get(r.kind, r.published_at) as any;
    const next = conn.prepare(
      "SELECT slug, title, published_at FROM reports WHERE kind = ? AND published_at > ? ORDER BY published_at ASC LIMIT 1"
    ).get(r.kind, r.published_at) as any;
    return { ...r, tags: parseTags(r.tags), prev: prev ?? null, next: next ?? null };
  });
}

export function upsertReport(input: {
  kind: string; slug: string; title: string; summary?: string | null; body_md: string;
  tags?: string[]; published_at?: string; source?: string;
}) {
  const now = new Date().toISOString();
  return q((conn) => {
    const existing = conn.prepare("SELECT id, created_at FROM reports WHERE kind = ? AND slug = ?")
      .get(input.kind, input.slug) as { id: number; created_at: string } | undefined;
    const published = input.published_at || now;
    const tags = JSON.stringify(input.tags ?? []);
    if (existing) {
      conn.prepare(
        `UPDATE reports SET title=?, summary=?, body_md=?, tags=?, published_at=?, source=?, updated_at=? WHERE id=?`
      ).run(input.title, input.summary ?? null, input.body_md, tags, published, input.source ?? "agent", now, existing.id);
      return { id: existing.id, created: false };
    }
    const r = conn.prepare(
      `INSERT INTO reports (kind, slug, title, summary, body_md, tags, published_at, source, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(input.kind, input.slug, input.title, input.summary ?? null, input.body_md, tags, published, input.source ?? "agent", now, now);
    return { id: Number(r.lastInsertRowid), created: true };
  });
}

export function deleteReport(id: number) {
  return q((conn) => conn.prepare("DELETE FROM reports WHERE id = ?").run(id).changes > 0);
}
