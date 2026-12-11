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

/* ---------- 日期钥匙：结果时刻 → 真实日期 ----------
 * 视频号/抖音的 run.log 绝大多数行只有 [HH:MM:SS]、没有日期。老实现用「从文件 mtime
 * 往回数时间回绕次数」倒推日期，只要某天整日没发（那天一行都没有）、日志被切分，或文件
 * 里混进了带 ISO 日期的新格式行，回绕次数就对不上，整段事件会被贴到错误日期上
 * （实测错 3~12 天，看板因此凭空多出「12-04 发了 6 条」）。
 *
 * 同平台带 ISO 段落头的 publish 日志里，段落头时刻就是这次尝试的结束时刻，和 run.log
 * 里那行 ✅/❌ 的时刻是同一个瞬间：实测视频号 27/27、抖音 45/45 精确相等，且全场没有
 * 重复时刻。所以直接用「结束时刻」当钥匙反查日期，不猜、不累计误差。
 */
const ANCHOR_LOGS = new Map([
  ["dy_run.log", "dy_publish.log"],
  ["sph_run.log", "sph_publish.log"],
]);

async function loadEndDays(file: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  let text: string;
  try { text = await fs.readFile(path.join(STATE, file), "utf8"); } catch { return map; }
  for (const line of text.split("\n")) {
    const h = line.match(/^===== (\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/);
    if (!h) continue;
    if (!map.has(h[2])) map.set(h[2], h[1]);   // 实测无重复时刻；万一撞车，先到先得
  }
  return map;
}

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
// 标题 → 台账里的真实发布日（发布当下写下的，用作日期自检的基准）
const titleToDay = new Map();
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
          const day = String(v.published_at ?? "").slice(0, 10);
          if (day) {
            titleToDay.set(full, day);
            titleToDay.set(full.slice(0, 120), day);
            titleToDay.set(full.slice(0, 20), day);
          }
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
    // 保留跨平台回写的行（id 以 ev- 开头，2026-12-11 抖音/小红书发布结果），只重建日志派生的行
    db.exec("DELETE FROM publish_events WHERE id NOT LIKE 'ev-%'");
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

  // 日期钥匙（视频号/抖音）：见 loadEndDays 注释。没有钥匙的平台退回 mtime 这一天，
  // 但 YouTube / 小红书 的日志每行都带 ISO 日期，走不到这个兜底。
  const endDays = ANCHOR_LOGS.has(src.file) ? await loadEndDays(ANCHOR_LOGS.get(src.file)!) : new Map<string, string>();
  const raw = text.split("\n").map((l) => l.trim()).filter(Boolean);
  // 起点取最早的段落头日期（Map 按文件顺序插入），只为让还没有结果的 pending 行有个合理落点；
  // 所有有结果的事件都会被 endDays 精确改写。
  let day = endDays.size ? endDays.values().next().value! : mtimeDay;

  let current = null;
  let prevSec: number | null = null;
  let lastCopyTitle = null;  // 小红书的标题写在「文案：xxx」那行
  for (const line of raw) {
    const p0 = parseLine(line, day);
    if (p0 && p0.hhmmss) {
      const sec = secOf(p0.hhmmss);
      if (prevSec != null && sec < prevSec - 60) day = addDays(day, 1);   // 跨天回绕（兜底）
      prevSec = sec;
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
        startTod: p.hhmmss,        // 只有时刻的行：等结果行再补真实日期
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
      // 结束时刻反查真实日期（见 loadEndDays 注释）：这一步同时修正 started_at 的日期，
      // 老实现错位的根源就是 started_at 只有自下而上的回绕推算。
      const endDay = p.hhmmss ? endDays.get(p.hhmmss) : null;
      if (endDay) {
        current.day = endDay;
        day = endDay;                       // 让后续兜底回绕从正确的日期接着走
        if (current.startTod) current.started_at = `${endDay}T${current.startTod}`;
        current.finished_at = `${endDay}T${p.hhmmss}`;
      } else {
        current.finished_at = p.at;
      }
      rows.push(current);
      current = null;
    }
  }
  if (current) rows.push(current);
}

/* ---------- 公司侧直发（xhs-flow 日志停写后的补位） ----------
 * 2026-12-05 04:10 之后 xhs-flow 的 run.log / 台账不再写：实际发布改走视频号 API
 * （publish_sph_api.py → 视频翻拍公司/state/publish-channels.log，队列见 content/queue/*.json）。
 * 只解析 xhs-flow 日志会让看板「发布记录」永远停在 12-05，所以这里把公司侧发布并进来：
 *   - 数据源：publish-channels.log，每次成功直发一行「ISO 时间 + slug + ui/api」
 *   - 标题：取队列里的 desc（真实发布文案），而不是 title（内部短标题）；
 *     看板按「标题前 12 字」匹配播放量，用 desc 才能挂上
 *   - 去重：同一天同 slug 的多行视为重试，合成 1 条（attempt 记次数）；
 *     与日志已解析出的事件按「同平台+同天+标题前 12 字」或「同平台+时间差 <10 分钟」判重
 */
const COMPANY_ROOT = process.env.BSF_ROOT || path.join(process.env.HOME || "", "视频翻拍公司");
const COMPANY_START_DAY = "2026-12-05";   // xhs-flow 停写日；更早的历史仍由日志/台账负责
const CHANNELS_LOG = path.join(COMPANY_ROOT, "state", "publish-channels.log");
const QUEUE_DIR = path.join(COMPANY_ROOT, "content", "queue");

const queueBySlug = new Map();
try {
  for (const f of await fs.readdir(QUEUE_DIR)) {
    if (!f.endsWith(".json") || f.includes(".bak")) continue;
    let q;
    try { q = JSON.parse(await fs.readFile(path.join(QUEUE_DIR, f), "utf8")); } catch { continue; }
    for (const it of q.items ?? []) {
      if (it?.slug && !queueBySlug.has(it.slug)) queueBySlug.set(it.slug, it);
    }
  }
} catch { /* 公司目录不在（例如 Pi）就跳过 */ }

const title12 = (t) => String(t || "").trim().slice(0, 12);
const sameDayTitle = new Set(rows.map((r) => `${r.platform}|${r.day}|${title12(r.title)}`));
const timesByPlatform = new Map();
for (const r of rows) {
  if (!r.started_at) continue;
  const arr = timesByPlatform.get(r.platform) ?? [];
  arr.push(new Date(r.started_at).getTime());
  timesByPlatform.set(r.platform, arr);
}

let companyAdded = 0;
try {
  const grouped = new Map();   // `${day}|${slug}` → { first, last, n }
  for (const line of (await fs.readFile(CHANNELS_LOG, "utf8")).split("\n")) {
    const m = line.trim().match(/^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}[^ ]*\s+(\S+)\s+(?:ui|api)$/);
    if (!m) continue;
    const day = m[1];
    if (day < COMPANY_START_DAY) continue;
    const at = line.trim().split(/\s+/)[0];
    const k = `${day}|${m[2]}`;
    const cur = grouped.get(k) ?? { first: at, last: at, n: 0 };
    if (at < cur.first) cur.first = at;
    if (at > cur.last) cur.last = at;
    cur.n++;
    grouped.set(k, cur);
  }
  for (const [k, g] of grouped) {
    const [day, slug] = k.split("|");
    const it = queueBySlug.get(slug);
    const title = String(it?.desc || it?.title || slug).trim().slice(0, 120);
    // 与日志事件判重：同天同平台同标题前 12 字，或同平台 10 分钟内已有记录
    if (sameDayTitle.has(`channels|${day}|${title12(title)}`)) continue;
    const t0 = new Date(g.first).getTime();
    const dupByTime = (timesByPlatform.get("channels") ?? []).some((t) => Number.isFinite(t) && Math.abs(t - t0) < 10 * 60 * 1000);
    if (dupByTime) continue;
    rows.push({
      platform: "channels", day,
      started_at: new Date(g.first).toISOString(), finished_at: new Date(g.last).toISOString(),
      title, status: "success", error: null, url: null,
      source_file: `${slug}.mp4`,   // slug 唯一，直接当视频标识（队列里文件名多为 final.mp4，会撞）
    });
    sameDayTitle.add(`channels|${day}|${title12(title)}`);
    companyAdded++;
  }
} catch { /* 没有 publish-channels.log 就只走 xhs-flow */ }
if (companyAdded) console.log(`公司侧直发补入 ${companyAdded} 条（publish-channels.log，${COMPANY_START_DAY} 起）`);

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

// 补统一视频标识（公司侧直发已经带了 slug 标识，别覆盖）
await loadTitleMap();
for (const r of rows) {
  if (r.source_file) continue;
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

// 自检：成功事件的日期应与台账 published_at 一致（台账是发布当下写的，是唯一真值）。
// 日志格式一变这里就会报警，而不是让错日期静静躺在看板里。
const dayDrift = kept.filter((r) => {
  if (r.status !== "success" || !r.title) return false;
  const truth = titleToDay.get(r.title.trim()) || titleToDay.get(r.title.trim().slice(0, 20));
  return !!truth && truth !== r.day;
});
if (dayDrift.length) {
  console.log(`⚠ ${dayDrift.length} 条成功事件的日期与台账不符（以台账为准，检查日志日期回推）：`);
  for (const r of dayDrift.slice(0, 5)) {
    console.log(`   ${r.platform} ${r.day} → 应为 ${titleToDay.get(r.title.trim()) ?? titleToDay.get(r.title.trim().slice(0, 20))}  ${r.title.slice(0, 24)}`);
  }
}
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
  // 保留跨平台回写的行（id 以 ev- 开头，2026-12-11 抖音/小红书发布结果），只重建日志派生的行
    db.exec("DELETE FROM publish_events WHERE id NOT LIKE 'ev-%'");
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
