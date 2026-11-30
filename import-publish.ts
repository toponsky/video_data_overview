/**
 * 解析 xhs-flow 的发布日志 → publish_events 表
 * 运行：npm run import:publish
 *
 * 覆盖四家的日志格式差异：
 *   YouTube  [ISO]        → 发布到 YouTube：<title> / ✅ YouTube 发布成功 <url> / ❌ YouTube失败：<err>
 *   抖音     [HH:MM:SS]   → 发布到抖音：<title>   / ✅ 抖音发布成功         / ❌ 抖音失败：<err>
 *   视频号   [HH:MM:SS]   → 发布到视频号：<title> / ✅ 视频号发布成功
 *   小红书   [YYYY-MM-DD HH:MM:SS] → ego lite 发布中 … / ✅ 发布成功
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { db } from "./db.ts";

const FLOW_DIR = process.env.XHS_FLOW_DIR || path.resolve(process.cwd(), "..", "xhs-flow");
const STATE = path.join(FLOW_DIR, "state");

const SOURCES = [
  { file: "yt_run.log", platform: "youtube", label: "YouTube" },
  { file: "dy_run.log", platform: "douyin", label: "抖音" },
  { file: "sph_run.log", platform: "channels", label: "视频号" },
  { file: "run.log", platform: "xhs", label: "小红书" },
];

db.exec(`
CREATE TABLE IF NOT EXISTS publish_events (
  id          TEXT PRIMARY KEY,
  platform    TEXT NOT NULL,
  day         TEXT NOT NULL,
  started_at  TEXT,
  finished_at TEXT,
  title       TEXT,
  status      TEXT,          -- success | failed | pending
  error       TEXT,
  url         TEXT,
  attempt     INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_pub_day ON publish_events(day, platform);
`);

const TS_ISO = /^\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[^\]]*)\]\s*(.*)$/;
const TS_FULL = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]\s*(.*)$/;
const TS_TIME = /^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/;

function parseLine(line, fallbackDay) {
  let m = line.match(TS_ISO);
  if (m) return { at: new Date(m[1]).toISOString(), body: m[2], day: m[1].slice(0, 10) };
  m = line.match(TS_FULL);
  if (m) return { at: new Date(m[1].replace(" ", "T")).toISOString(), body: m[2], day: m[1].slice(0, 10) };
  m = line.match(TS_TIME);
  if (m) return { at: `${fallbackDay}T${m[1]}`, body: m[2], day: fallbackDay };
  return null;
}

const rows = [];
const JSON_OUT = path.resolve(process.cwd(), "data", "publish.json");
const hasLogs = await fs.access(path.join(STATE, "yt_run.log")).then(() => true).catch(() => false);

if (!hasLogs) {
  // Pi 上没有 xhs-flow，直接读 Mac 同步过来的 JSON
  try {
    const dump = JSON.parse(await fs.readFile(JSON_OUT, "utf8"));
    db.exec("BEGIN");
    db.exec("DELETE FROM publish_events");
    const ins0 = db.prepare(`INSERT INTO publish_events (id,platform,day,started_at,finished_at,title,status,error,url,attempt) VALUES (?,?,?,?,?,?,?,?,?,?)`);
    for (const r of dump.events ?? []) ins0.run(r.id, r.platform, r.day, r.started_at, r.finished_at, r.title, r.status, r.error, r.url, r.attempt);
    db.exec("COMMIT");
    console.log(`从 data/publish.json 导入 ${(dump.events ?? []).length} 条发布事件`);
    process.exit(0);
  } catch (e) {
    console.log("没有发布日志也没有 publish.json，跳过");
    process.exit(0);
  }
}

for (const src of SOURCES) {
  const file = path.join(STATE, src.file);
  let text;
  try { text = await fs.readFile(file, "utf8"); } catch { continue; }
  const stat = await fs.stat(file);
  const fallbackDay = stat.mtime.toISOString().slice(0, 10);

  let current = null;
  for (const line of text.split("\n")) {
    const p = parseLine(line.trim(), fallbackDay);
    if (!p) continue;
    const b = p.body;
    // 通知投递失败等噪音不算发布结果
    if (/投递/.test(b)) continue;

    // 开始一次发布
    if (/→ 发布到|发布中/.test(b) && !/失败|成功/.test(b)) {
      if (current) rows.push(current);            // 上一条没有结果，记为未完成
      const m = b.match(/发布到\s*([^：:]+)[：:]\s*(.+)$/);
      current = {
        platform: src.platform,
        day: p.day,
        started_at: p.at,
        finished_at: null,
        title: m ? m[2].trim().slice(0, 120) : null,
        status: "pending",
        error: null,
        url: null,
      };
      continue;
    }

    // 结果
    if (current && (/✅/.test(b) || /❌/.test(b) || /发布成功|发布失败/.test(b))) {
      if (/✅|发布成功/.test(b)) {
        current.status = "success";
        const u = b.match(/https?:\/\/\S+/);
        if (u) current.url = u[0];
      } else if (/❌/.test(b) || /发布失败/.test(b)) {
        current.status = "failed";
        current.error = b.replace(/^[^：:]*[：:]?\s*/, "").slice(0, 80);
      }
      current.finished_at = p.at;
      rows.push(current);
      current = null;
    }
  }
  if (current) rows.push(current);
}

// 计算同一天同平台同标题的尝试次数
const attempts = new Map();
for (const r of rows) {
  // 没有标题的事件无法归属，不参与重试计数
  const key = r.title ? `${r.platform}|${r.day}|${r.title}` : `${r.platform}|${r.day}|${r.started_at}`;
  attempts.set(key, (attempts.get(key) ?? 0) + 1);
  r.attempt = attempts.get(key);
  r.id = crypto.createHash("sha1").update(`${key}|${r.started_at}|${r.attempt}`).digest("hex").slice(0, 16);
}

const ins = db.prepare(`
  INSERT INTO publish_events (id,platform,day,started_at,finished_at,title,status,error,url,attempt)
  VALUES (?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET
    finished_at=excluded.finished_at, title=excluded.title, status=excluded.status,
    error=excluded.error, url=excluded.url, attempt=excluded.attempt
`);

// 日志是唯一事实来源：每次重建，避免历史解析错误累积
db.exec("BEGIN");
try {
  db.exec("DELETE FROM publish_events");
  for (const r of rows) {
    ins.run(r.id, r.platform, r.day, r.started_at, r.finished_at, r.title, r.status, r.error, r.url, r.attempt);
  }
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}

await fs.mkdir(path.dirname(JSON_OUT), { recursive: true });
await fs.writeFile(JSON_OUT, JSON.stringify({ generated_at: new Date().toISOString(), events: rows }, null, 1), "utf8");

const summary = db.prepare(`
  SELECT day, platform, COUNT(*) n,
         SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) ok,
         SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) bad
  FROM publish_events GROUP BY day, platform ORDER BY day DESC LIMIT 12
`).all();

console.log(`发布事件 ${rows.length} 条`);
for (const s of summary) console.log(`  ${s.day} ${s.platform}: ${s.n} 次（成功 ${s.ok} / 失败 ${s.bad}）`);
