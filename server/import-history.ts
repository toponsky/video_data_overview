/**
 * 导入 YouTube 历史快照（data/yt-history.json → video_metrics）
 * Pi 上没有 OAuth token，靠这个把回填结果同步过去
 */
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "./db.ts";

const FILE = path.resolve(process.cwd(), "data", "yt-history.json");
let dump;
try { dump = JSON.parse(await fs.readFile(FILE, "utf8")); }
catch { console.log("没有 data/yt-history.json，跳过历史导入"); process.exit(0); }

const ins = db.prepare(`
  INSERT INTO video_metrics (platform_id, video_id, captured_on, views, likes, comments, shares, favorites, impressions, ctr, avg_view_s, updated_at)
  VALUES ('youtube',?,?,?,?,?,?,NULL,NULL,NULL,NULL,?)
  ON CONFLICT(platform_id, video_id, captured_on) DO UPDATE SET
    views=excluded.views, likes=excluded.likes, comments=excluded.comments,
    shares=excluded.shares, updated_at=excluded.updated_at
`);

db.exec("BEGIN");
try {
  for (const r of dump.rows || []) {
    ins.run(r.video_id, r.captured_on, r.views, r.likes, r.comments, r.shares, new Date().toISOString());
  }
  db.exec("COMMIT");
} catch (e) { db.exec("ROLLBACK"); throw e; }

const span = db.prepare("SELECT MIN(captured_on) a, MAX(captured_on) b, COUNT(*) n FROM video_metrics WHERE platform_id='youtube'").get();
console.log(`历史快照导入 ${(dump.rows || []).length} 行`, span);
