import { q } from "./db.ts";

export function listChannelStats(days = 7, limit = 60) {
  return q((db) => {
    const rows = db.prepare(`
      SELECT v.id, v.title, v.published_at, v.views, v.likes, v.comments, v.shares,
             (SELECT avg_view_s FROM video_metrics WHERE platform_id=v.platform_id AND video_id=v.id ORDER BY captured_on DESC LIMIT 1) AS avg_view_s,
             (SELECT completion_rate FROM video_metrics WHERE platform_id=v.platform_id AND video_id=v.id ORDER BY captured_on DESC LIMIT 1) AS completion_rate,
             (SELECT recommends FROM video_metrics WHERE platform_id=v.platform_id AND video_id=v.id ORDER BY captured_on DESC LIMIT 1) AS recommends,
             (SELECT follows FROM video_metrics WHERE platform_id=v.platform_id AND video_id=v.id ORDER BY captured_on DESC LIMIT 1) AS follows,
             (SELECT cover FROM company_videos WHERE video_id = v.id LIMIT 1) AS cover,
             (SELECT url   FROM company_videos WHERE video_id = v.id LIMIT 1) AS url,
             (SELECT slug  FROM company_videos WHERE video_id = v.id LIMIT 1) AS slug,
             (SELECT COUNT(*) FROM retention_curves r WHERE r.video_id = v.id) AS has_curve
      FROM videos v
      WHERE v.platform_id = 'channels'
        AND v.published_at IS NOT NULL
        AND date(v.published_at) >= date('now', ?)
      ORDER BY v.published_at DESC
      LIMIT ?
    `).all(`-${Math.max(1, days)} day`, limit);
    return { days, items: rows };
  });
}

export function getRetention(videoId: string) {
  return q((db) => {
    const row = db.prepare(
      "SELECT video_id, captured_at, series_json FROM retention_curves WHERE video_id = ? ORDER BY captured_at DESC LIMIT 1"
    ).get(videoId) as any;
    if (!row) return { video_id: videoId, series: [] };
    let series: any[] = [];
    try { series = JSON.parse(row.series_json); } catch {}
    return { video_id: videoId, captured_at: row.captured_at, series };
  });
}
