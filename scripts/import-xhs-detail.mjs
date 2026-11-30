// 把 xhs_stats.py 采集的详细数据写进数据库
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "../server/db.ts";

const FILE = process.argv[2] || "../xhs-flow/state/xhs_detail.json";
const raw = await fs.readFile(path.resolve(process.cwd(), FILE), "utf8");
const dump = JSON.parse(raw);
const notes = dump.notes || [];
const today = new Date().toISOString().slice(0, 10);

const up = db.prepare(`UPDATE videos SET views=?, likes=?, favorites=?, shares=?, comments=?,
  impressions=?, exit_2s_rate=?, finish_5s_rate=?, full_view_rate=?, avg_watch_s=?,
  followers_gain=?, interaction_rate=?, url=COALESCE(url, ?)
  WHERE platform_id='xhs' AND id=?`);
const insV = db.prepare(`INSERT INTO videos (platform_id,id,title,published_at,type,views,likes,comments,shares,favorites,impressions,url)
  VALUES ('xhs',?,?,?, 'video', ?,?,?,?,?,?,?)
  ON CONFLICT(platform_id,id) DO NOTHING`);
const delM = db.prepare("DELETE FROM video_metrics WHERE platform_id='xhs' AND video_id=? AND captured_on=?");
const insM = db.prepare(`INSERT INTO video_metrics (platform_id,video_id,captured_on,views,likes,comments,shares,favorites,impressions,
  exit_2s_rate,finish_5s_rate,full_view_rate,avg_watch_s,followers_gain,interaction_rate,updated_at)
  VALUES ('xhs',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

let n = 0;
const nn = (v) => (v == null || v < 0 ? null : v);
db.exec("BEGIN");
try {
  for (const note of notes) {
    const s = note.stats || {};
    if (!note.id) continue;
    const views = s.view_count ?? s.read_count ?? nn(s.impl_count);
    const published = (note.time || "").replace(" ", "T");
    insV.run(note.id, note.title || "", published, views, s.like_count ?? 0, s.comment_count ?? 0,
             s.share_count ?? 0, s.collect_count ?? 0, nn(s.impl_count), note.url || null);
    up.run(views, s.like_count ?? 0, s.collect_count ?? 0, s.share_count ?? 0, s.comment_count ?? 0,
           nn(s.impl_count), nn(s.exit_view2s_rate), nn(s.finish5s_rate),
           nn(s.full_view_rate), nn(s.view_time_avg), nn(s.rise_fans_count),
           nn(s.interaction_rate), note.url || null, note.id);
    delM.run(note.id, today);
    insM.run(note.id, today, views, s.like_count ?? 0, s.comment_count ?? 0, s.share_count ?? 0,
             s.collect_count ?? 0, nn(s.impl_count), nn(s.exit_view2s_rate),
             nn(s.finish5s_rate), nn(s.full_view_rate), nn(s.view_time_avg),
             nn(s.rise_fans_count), nn(s.interaction_rate), new Date().toISOString());
    n++;
  }
  db.exec("COMMIT");
} catch (e) { db.exec("ROLLBACK"); throw e; }
console.log(`导入小红书详细数据 ${n} 条`);
