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
import { db, DB_PATH } from "./db.ts";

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

// 迁移：加统一视频标识列（已存在会抛错，忽略）
try { db.exec("ALTER TABLE publish_events ADD COLUMN source_file TEXT"); } catch {}

const TS_ISO = /^\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[^\]]*)\]\s*(.*)$/;
const TS_FULL = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]\s*(.*)$/;
const TS_TIME = /^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/;

const secOf = (hhmmss: string) => {
  const [h, mi, s] = hhmmss.split(":").map(Number);
  return h * 3600 + mi * 60 + s;
};
const addDays = (day: string, n: number) => {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function parseLine(line, day) {
  let m = line.match(TS_ISO);
  if (m) return { at: new Date(m[1]).toISOString(), body: m[2], day: m[1].slice(0, 10), hhmmss: null };
  m = line.match(TS_FULL);
  if (m) return { at: new Date(m[1].replace(" ", "T")).toISOString(), body: m[2], day: m[1].slice(0, 10), hhmmss: null };
  m = line.match(TS_TIME);
  if (m) return { at: `${day}T${m[1]}`, body: m[2], day, hhmmss: m[1] };
  return null;
}

// 标题 → 源文件名：各平台标题不同，但台账里 title 和 path 是一对
const titleToFile = new Map();
async function loadTitleMap() {
  const dir = path.join(FLOW_DIR, "state");
  let ok = true;
  try { await fs.access(dir); } catch { ok = false; }
  if (!ok) return;
  for (const f of ["ledger.json", "dy_ledger.json", "yt_ledger.json", "sph_ledger.json"]) {
    try {
      const d = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
      for (const v of Object.values(d.items ?? {})) {
        const t = v && v.title;
        const pth = v && v.path;
        if (t && pth) {
          const full = String(t).trim();
          const file = String(pth).split("/").pop();
          titleToFile.set(full, file);
          titleToFile.set(full.slice(0, 120), file);   // 事件标题截断到 120
          titleToFile.set(full.slice(0, 20), file);    // 日志里标题可能只留前几十字
        }
      }
    } catch {}
  }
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
    const ins0 = db.prepare(`INSERT INTO publish_events (id,platform,day,started_at,finished_at,title,status,error,url,attempt,source_file) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const r of dump.events ?? []) ins0.run(r.id, r.platform, r.day, r.started_at, r.finished_at, r.title, r.status, r.error, r.url, r.attempt, r.source_file ?? null);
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
  const mtimeDay = stat.mtime.toISOString().slice(0, 10);

  // 先用 mtime 当「最后一天」，数出日志里时间回绕（跨天）的次数，反推第一天的日期
  const raw = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let rollovers = 0, prevSec = null;
  for (const line of raw) {
    const m = line.match(TS_TIME);
    if (!m) continue;
    const sec = secOf(m[1]);
    if (prevSec != null && sec < prevSec - 60) rollovers++;
    prevSec = sec;
  }
  let day = addDays(mtimeDay, -rollovers);

  let current = null;
  let curSec = null;
  let lastCopyTitle = null;  // 小红书的标题写在「文案：xxx」那行
  for (const line of raw) {
    const p0 = parseLine(line, day);
    if (p0 && p0.hhmmss) {
      const sec = secOf(p0.hhmmss);
      if (curSec != null && sec < curSec - 60) day = addDays(day, 1);
      curSec = sec;
    }
    const p = p0 ? { ...p0, day: p0.hhmmss ? day : p0.day, at: p0.hhmmss ? `${day}T${p0.hhmmss}` : p0.at } : null;
    if (!p) continue;
    const b = p.body;
    // 通知投递失败等噪音不算发布结果
    if (/投递/.test(b)) continue;

    // 记录文案标题（小红书日志格式：文案：标题 ｜ tags=...）
    const copym = b.match(/文案[：:]\s*(.+?)(?:\s*｜|\s*\||$)/);
    if (copym) { lastCopyTitle = copym[1].trim().slice(0, 120); continue; }

    // 开始一次发布
    if (/→ 发布到|发布中/.test(b) && !/失败|成功/.test(b)) {
      if (current) rows.push(current);            // 上一条没有结果，记为未完成
      const m = b.match(/发布到\s*([^：:]+)[：:]\s*(.+)$/);
      current = {
        platform: src.platform,
        day: p.day,
        started_at: p.at,
        finished_at: null,
        title: m ? m[2].trim().slice(0, 120) : (lastCopyTitle || null),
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
  INSERT INTO publish_events (id,platform,day,started_at,finished_at,title,status,error,url,attempt,source_file)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET
    finished_at=excluded.finished_at, title=excluded.title, status=excluded.status,
    error=excluded.error, url=excluded.url, attempt=excluded.attempt
`);

// 补统一视频标识
await loadTitleMap();
for (const r of rows) {
  const key = (r.title || "").trim();
  r.source_file = key
    ? (titleToFile.get(key) || titleToFile.get(key.slice(0, 20)) || null)
    : null;
}

// 重试折叠：同一平台同一天，成功事件前 2 小时内的失败属于同一条视频的中间失败
const retryWindow = 30 * 60 * 1000;  // 只有 30 分钟内的失败才算同一条视频的重试
for (const ok of rows.filter((r) => r.status === "success")) {
  const okAt = new Date(ok.started_at).getTime();
  for (const f of rows) {
    if (f === ok || f.status !== "failed") continue;
    if (f.platform !== ok.platform || f.day !== ok.day) continue;
    const fAt = new Date(f.started_at).getTime();
    if (Number.isFinite(fAt) && okAt - fAt > 0 && okAt - fAt <= retryWindow) {
      f.superseded = true;
    }
  }
}
const kept = rows.filter((r) => !r.superseded);
console.log(`发布事件 ${kept.length} 条（已折叠 ${rows.length - kept.length} 条重试失败）`);
// 重建前先备份，出问题可回滚
try {
  const bakDir = path.resolve(process.cwd(), "data", "backups");
  await fs.mkdir(bakDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await fs.copyFile(DB_PATH, path.join(bakDir, `videostats-${stamp}.db`));
} catch (e) { console.log("备份跳过:", String(e).slice(0, 60)); }

// 日志是唯一事实来源：每次重建，避免历史解析错误累积
db.exec("BEGIN");
try {
  db.exec("DELETE FROM publish_events");
  for (const r of kept) {
    ins.run(r.id, r.platform, r.day, r.started_at, r.finished_at, r.title, r.status, r.error, r.url, r.attempt, r.source_file ?? null);
  }
  db.exec("COMMIT");
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}

await fs.mkdir(path.dirname(JSON_OUT), { recursive: true });
await fs.writeFile(JSON_OUT, JSON.stringify({ generated_at: new Date().toISOString(), events: kept.map(({ id, platform, day, started_at, finished_at, title, status, error, url, attempt, source_file }) => ({ id, platform, day, started_at, finished_at, title, status, error, url, attempt, source_file })) }, null, 1), "utf8");

const summary = db.prepare(`
  SELECT day, platform, COUNT(*) n,
         SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) ok,
         SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) bad
  FROM publish_events GROUP BY day, platform ORDER BY day DESC LIMIT 12
`).all();

for (const s of summary) console.log(`  ${s.day} ${s.platform}: ${s.n} 次（成功 ${s.ok} / 失败 ${s.bad}）`);
