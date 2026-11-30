import { q } from "./db.ts";

export function listReviews(days = 30) {
  return q((db) => db.prepare(
    "SELECT day, summary, analysis, plan_md, review_md, updated_at FROM daily_reviews ORDER BY day DESC LIMIT ?"
  ).all(days) as any[]);
}

export function upsertReview(body: any) {
  const now = new Date().toISOString();
  q((db) => db.prepare(`
    INSERT INTO daily_reviews (day, summary, analysis, plan_md, review_md, updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(day) DO UPDATE SET
      summary=excluded.summary, analysis=excluded.analysis,
      plan_md=excluded.plan_md, review_md=excluded.review_md, updated_at=excluded.updated_at
  `).run(body.day, body.summary ?? null, body.analysis ?? null, body.plan_md ?? null, body.review_md ?? null, now));
  return { ok: true, day: body.day };
}
