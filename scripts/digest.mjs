/**
 * 每日运营简报：读 SQLite → 生成摘要 → 调 notify.py 发飞书 + 邮件
 * 用法：node scripts/digest.mjs [--dry]
 */
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const DRY = process.argv.includes("--dry");
const db = new DatabaseSync(path.join(process.cwd(), "data", "videostats.db"));
const iso = (d) => d.toISOString().slice(0, 10);
const today = new Date();
const yesterday = iso(new Date(today.getTime() - 864e5));
const weekAgo = iso(new Date(today.getTime() - 7 * 864e5));

const LABEL = { youtube: "YouTube", channels: "视频号", douyin: "抖音", xhs: "小红书" };

/* ---------- 1. 昨日发布 ---------- */
const pub = db.prepare(`
  SELECT platform, COUNT(*) n,
         SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) ok,
         SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) bad,
         SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) pending
  FROM publish_events WHERE day=? GROUP BY platform ORDER BY platform
`).all(yesterday);

const pubLines = pub.map((p) =>
  `· ${LABEL[p.platform] ?? p.platform}：成功 ${p.ok}${p.bad ? `，失败 ${p.bad}` : ""}${p.pending ? `，未完成 ${p.pending}` : ""}`
);

// 每条视频 × 每个平台：直接读 xhs-flow 台账，按源文件名对齐（跨平台标题不同也能归到一起）
const XF = path.join(process.env.HOME, "Documents/deepseek-harness/default-workspace/xhs-flow/state");
const LEDGERS = [["小红书", "ledger.json"], ["视频号", "sph_ledger.json"], ["抖音", "dy_ledger.json"], ["YouTube", "yt_ledger.json"]];
const byFile = new Map();
// 台账里出现过的标题（按平台），用来判断「采集侧看到的这条视频是否已被台账记录」
const coveredTitles = new Map();
for (const [label, fname] of LEDGERS) {
  let d;
  try { d = JSON.parse(fs.readFileSync(path.join(XF, fname), "utf8")); } catch { continue; }
  for (const v of Object.values(d.items ?? {})) {
    if (v.title) {
      if (!coveredTitles.has(label)) coveredTitles.set(label, []);
      coveredTitles.get(label).push(v.title);
    }
    const day = (v.published_at || v.updated || "").slice(0, 10);
    const isFail = v.status === "failed";
    if (day !== yesterday) continue;
    if (v.status !== "published" && !isFail) continue;
    const base = path.basename(v.path || "") || (v.title || "（无标题）");
    if (!byFile.has(base)) byFile.set(base, { title: v.title || base, cells: {} });
    const row = byFile.get(base);
    if (v.title && !row.title) row.title = v.title;
    const cur = row.cells[label];
    if (cur && cur.startsWith("✅")) continue;
    row.cells[label] = v.status === "published" ? "✅" : `❌${v.last_error ? `（${String(v.last_error).split(":")[0]}）` : ""}`;
  }
}
const videoLines = [...byFile.values()].map((r) => [
  `· ${r.title.slice(0, 26)}`,
  `   ${Object.entries(LABEL).map(([id, label]) => `${label} ${r.cells[label] ?? "—"}`).join(" · ")}`,
]).flat();

// publish_events 是发布流程的正式流水（2026-12-10 起视频号直发也并进来了）。
// xhs-flow 台账 12-05 停更后，台账已经看不到新发布，这份流水才是真值；有就用它。
const dayEvents = db.prepare(
  "SELECT platform, title, source_file, status FROM publish_events WHERE day=? AND status='success' ORDER BY started_at"
).all(yesterday);
const evByVideo = new Map();
for (const e of dayEvents) {
  if (!e.title) continue;
  const k = e.source_file || `t:${String(e.title).replace(/\s+/g, " ").trim().slice(0, 12)}`;
  if (!evByVideo.has(k)) evByVideo.set(k, { title: e.title, cells: {} });
  const row = evByVideo.get(k);
  if (e.platform && !row.cells[e.platform]) row.cells[e.platform] = "✅";
}
const eventVideoLines = [...evByVideo.values()]
  .sort((a, b) => Object.keys(b.cells).length - Object.keys(a.cells).length)
  .map((r) => [
    `· ${r.title.slice(0, 26)}`,
    `   ${Object.entries(LABEL).map(([id, label]) => `${label} ${r.cells[id] ?? "—"}`).join(" · ")}`,
  ])
  .flat();
const videoLinesFinal = eventVideoLines.length ? eventVideoLines : videoLines;
// 已经出现在发布流水里的视频，不要再用「采集侧补录」重复列一遍
const eventTitle12 = new Set([...evByVideo.values()].map((r) => String(r.title).replace(/\s+/g, " ").trim().slice(0, 12)));
const inEvents = (title) => eventTitle12.has(String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 12));

// 采集侧补录：平台数据里确实上线了、但没走 xhs-flow 台账的视频
// （生活小妙招 / 婆媳剧情 / AI 歌曲这几条产线不走那个流程，以前日报完全看不见）
const normTitle = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const inLedger = (platformId, title) => {
  const t = normTitle(title);
  if (!t) return false;
  return (coveredTitles.get(LABEL[platformId]) ?? []).some((lt) => {
    const a = normTitle(lt);
    return a && (t === a || t.startsWith(a) || a.startsWith(t) || t.slice(0, 16) === a.slice(0, 16));
  });
};
const dayVideos = db.prepare(
  "SELECT platform_id, title, views FROM videos WHERE substr(published_at,1,10)=? ORDER BY platform_id, views DESC"
).all(yesterday);
const extraLines = dayVideos
  .filter((v) => !inLedger(v.platform_id, v.title) && !inEvents(v.title))
  .map((v) => `· ${normTitle(v.title).slice(0, 34)} —— ${LABEL[v.platform_id] ?? v.platform_id} ✅（未走 xhs-flow 台账）`);

const errors = db.prepare(`
  SELECT error, COUNT(*) n FROM publish_events
  WHERE day=? AND status='failed' AND error IS NOT NULL
  GROUP BY error ORDER BY n DESC LIMIT 4
`).all(yesterday);

/* ---------- 2. 近 7 天增量 ---------- */
const snapshotRows = db.prepare(`
  SELECT m.platform_id, m.video_id, m.captured_on, m.views, m.likes, m.shares, m.comments,
         v.title, v.published_at
  FROM video_metrics m JOIN videos v ON v.platform_id=m.platform_id AND v.id=m.video_id
  ORDER BY m.video_id, m.captured_on
`).all();

const byVideo = new Map();
for (const r of snapshotRows) {
  const k = `${r.platform_id}|${r.video_id}`;
  if (!byVideo.has(k)) byVideo.set(k, []);
  byVideo.get(k).push(r);
}

const signed = (n) => `${n > 0 ? "+" : ""}${Number(n).toLocaleString()}`;
const lastSeen = new Map();          // 平台 → 最近一次快照日期
const deltaByPlatform = new Map();   // 老片：7 天前已有基线，算增长
const freshByPlatform = new Map();   // 新片：7 天内才首次出现，7 天前无基线
const growth = [];
for (const [, list] of byVideo) {
  const latest = list[list.length - 1];
  if (!lastSeen.has(latest.platform_id) || latest.captured_on > lastSeen.get(latest.platform_id)) {
    lastSeen.set(latest.platform_id, latest.captured_on);
  }
  // 报告期内没有新快照（平台停采 / 采集失败）：旧数字不是这 7 天的增量，不能拿来充数
  if (latest.captured_on < yesterday) continue;
  const base = [...list].reverse().find((r) => r.captured_on < weekAgo);

  // 7 天前没有基线 = 这 7 天新上线的视频。
  // 原来这里直接 continue 掉，增量就只剩老片长尾：视频号 11-28 那 6 条剧情片半个月跑了
  // 3.1 万播放，日报却一个字都没体现，看上去「视频号只涨 2 千」。新片必须单独记一笔。
  if (!base) {
    const v = latest.views ?? 0;
    const f = freshByPlatform.get(latest.platform_id) ?? { views: 0, videos: 0 };
    f.views += v; f.videos++;
    freshByPlatform.set(latest.platform_id, f);
    if (v > 0) growth.push({ title: latest.title, views: v, likes: null, age: latest.published_at,
                             platform: latest.platform_id, fresh: true });
    continue;
  }

  const dv = (latest.views ?? 0) - (base.views ?? 0);
  // 点赞缺失（API 没取到）不能当 0 算，否则会凭空造出一个负数增量
  const likesKnown = latest.likes != null && base.likes != null;
  const dl = likesKnown ? latest.likes - base.likes : 0;
  const cur = deltaByPlatform.get(latest.platform_id) ?? { views: 0, likes: 0, videos: 0, likesUnknown: 0 };
  cur.views += dv; cur.likes += dl; cur.videos++;
  if (!likesKnown) cur.likesUnknown++;
  deltaByPlatform.set(latest.platform_id, cur);
  if (dv > 0) growth.push({ title: latest.title, views: dv, likes: dl, age: latest.published_at,
                            platform: latest.platform_id, fresh: false });
}
growth.sort((a, b) => b.views - a.views);

// 老片增量与「新片首发播放」是两种不同的东西，混在一个数里会两头失真：
// 老片可比历史、看长尾衰减；新片看的是这波内容本身有没有跑起来。
const platTotal = (p) => (deltaByPlatform.get(p)?.views ?? 0) + (freshByPlatform.get(p)?.views ?? 0);
const deltaLines = [...new Set([...deltaByPlatform.keys(), ...freshByPlatform.keys()])]
  .sort((a, b) => platTotal(b) - platTotal(a))
  .flatMap((p) => {
    const out = [];
    // 本轮没采到、只沿用前一天快照的平台，必须标出截止日，别让读者以为是今早的数
    const seen = lastSeen.get(p);
    const lateText = seen && seen < iso(today) ? `｜数据停在 ${seen}` : "";
    const v = deltaByPlatform.get(p);
    const f = freshByPlatform.get(p);
    if (v) {
      const likeText = v.likesUnknown === 0
        ? ` / ${signed(v.likes)} 赞`
        : v.likesUnknown === v.videos
          ? "（点赞未采到）"
          : ` / ${signed(v.likes)} 赞（${v.likesUnknown} 条缺点赞数据）`;
      out.push(`· ${LABEL[p] ?? p}｜老片：${signed(v.views)} 播放${likeText}（${v.videos} 条有 7 天前基线）`);
    }
    if (f) {
      out.push(`  ${LABEL[p] ?? p}｜新片：${signed(f.views)} 播放（${f.videos} 条 7 天内上线，7 天前无基线）${lateText}`);
    }
    return out;
  });

// 停在旧快照上的平台（本轮没采）单独标出来，不让旧数据冒充近 7 天增量
const staleLines = [...lastSeen.entries()]
  .filter(([, d]) => d < yesterday)
  .sort((a, b) => b[1].localeCompare(a[1]))
  .map(([p, d]) => `· ${LABEL[p] ?? p}：数据停在 ${d}（此后无采集），不计增量`);

/* ---------- 3. 增长最快 ---------- */
const ageText = (isoStr) => {
  if (!isoStr) return "—";
  const d = Math.round((Date.now() - new Date(isoStr).getTime()) / 864e5);
  return d >= 365 ? `${(d / 365).toFixed(1)} 年` : `${d} 天`;
};
const topLines = growth.slice(0, 5).map((g, i) =>
  `${i + 1}. ${g.title.slice(0, 28)} —— +${g.views}（${g.fresh ? `新片 · 上线 ${ageText(g.age)}` : ageText(g.age)}）`
);

/* ---------- 4. 组装 ---------- */
const body = [
  `📊 视频数据日报 · ${yesterday}`,
  "",
  "【昨日新视频】",
  ...(videoLinesFinal.length ? videoLinesFinal : ["· 无发布记录"]),
  ...(extraLines.length ? ["", "· 采集侧另有下列视频已上线（未走 xhs-flow 台账）：", ...extraLines] : []),
  "",
  "【近 7 天增量】",
  ...(deltaLines.length || staleLines.length ? [...deltaLines, ...staleLines] : ["· 暂无可对比的基线快照"]),
  "",
  "【增长最快 Top 5】",
  ...(topLines.length ? topLines : ["· 无数据"]),
  "",
  "—— 完整数据：http://192.168.178.132:8080",
].join("\n");

if (DRY) {
  console.log(body);
  process.exit(0);
}

const notify = path.join(process.env.HOME, ".agents/skills/video-stats-collect/scripts/notify.py");

// 同一个报告日只发一封：05:00 封账发过之后，白天/晚上的补采轮次不再重复发邮件。
// 想重发用 --force（例如 05:00 采集失败、后来补采成功需要更正）。
const stateFile = path.join(process.cwd(), "data", "digest-state.json");
let sent = null;
try { sent = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
if (!process.argv.includes("--force") && sent?.reportDay === yesterday) {
  console.log(`日报（截至 ${yesterday}）已于 ${sent.sentAt} 发出，本日不重复发送；重发加 --force`);
  process.exit(0);
}

try {
  const out = execFileSync(notify, ["--title", `视频数据日报 · ${yesterday}`, "--body", body], { encoding: "utf8" });
  console.log("通知已发送:", out.trim());
  fs.writeFileSync(stateFile, JSON.stringify({ reportDay: yesterday, sentAt: new Date().toISOString() }, null, 1) + "\n");
} catch (e) {
  console.error("通知发送失败:", e.message);
  process.exit(1);
}
