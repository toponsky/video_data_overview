/**
 * 把当天的 GitHub 热门项目追加到当天日报正文末尾（幂等，可重复执行）
 *
 * 安全设计：
 *  - 只改 body_md 里 <!-- github-skills:start/end --> 之间的内容
 *  - 修改前把旧正文存进 report_revisions，随时可回滚
 *  - 找不到当天日报就跳过，不新建
 *
 * 运行：node scripts/append-github-section.mjs [--date 2026-11-26] [--kind comfyui-daily]
 */
import { DatabaseSync } from "node:sqlite";

const DB = process.env.PULSE_DB || "/opt/videostats/data/videostats.db";
const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin" }).format(new Date());
const day = arg("--date", today);
const kind = arg("--kind", process.env.REPORT_KIND || "comfyui-daily");

const db = new DatabaseSync(DB);
db.exec(`
CREATE TABLE IF NOT EXISTS report_revisions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id  INTEGER NOT NULL,
  body_md    TEXT NOT NULL,
  reason     TEXT,
  created_at TEXT NOT NULL
);
`);

const rows = db
  .prepare("SELECT day, category, cat_label, rank, repo, stars, lang, pushed_at, description, url FROM github_skills WHERE day=? ORDER BY category, rank")
  .all(day);

if (!rows.length) {
  console.log(`${day} 没有 GitHub 数据，跳过（先跑 scripts/github-skills.mjs）`);
  process.exit(0);
}

// 按分类聚合，保持 CATEGORIES 的顺序
const order = ["drama", "video", "voice", "solo", "review"];
const byCat = new Map();
for (const r of rows) {
  if (!byCat.has(r.category)) byCat.set(r.category, { label: r.cat_label || r.category, items: [] });
  byCat.get(r.category).items.push(r);
}
const cats = [...byCat.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));

const nf = (n) => Number(n).toLocaleString("en-US");
const section = [
  "<!-- github-skills:start -->",
  "",
  "## 今日 GitHub 热门",
  "",
  `> 口径：近 30 天有更新的仓库，按 star 排序，每类前 5 · 抓取于 ${day}`,
  "",
  ...cats.flatMap(([, c]) => [
    `### ${c.label}`,
    "",
    ...c.items.map((it) => {
      const desc = it.description ? ` — ${it.description}` : "";
      const lang = it.lang ? ` · ${it.lang}` : "";
      return `- [${it.repo}](${it.url}) ★${nf(it.stars)}${lang} · 更新 ${it.pushed_at || "未知"}${desc}`;
    }),
    "",
  ]),
  "<!-- github-skills:end -->",
].join("\n");

const report = db
  .prepare(
    `SELECT id, body_md FROM reports
      WHERE kind = ? AND (slug = ? OR substr(published_at,1,10) = ?)
      ORDER BY published_at DESC LIMIT 1`,
  )
  .get(kind, day, day);

if (!report) {
  console.log(`${day} 没有 kind=${kind} 的日报，跳过`);
  process.exit(0);
}

const oldBody = report.body_md ?? "";
const START = "<!-- github-skills:start -->";
const END = "<!-- github-skills:end -->";
const si = oldBody.indexOf(START);
const ei = oldBody.indexOf(END);

let newBody;
if (si >= 0 && ei > si) {
  newBody = oldBody.slice(0, si) + section + oldBody.slice(ei + END.length);
  console.log("替换已有 GitHub 段落");
} else {
  newBody = `${oldBody.replace(/\s+$/, "")}\n\n${section}\n`;
  console.log("追加 GitHub 段落");
}

if (newBody === oldBody) {
  console.log("内容无变化，跳过写入");
  process.exit(0);
}

db.prepare("INSERT INTO report_revisions (report_id, body_md, reason, created_at) VALUES (?,?,?,?)")
  .run(report.id, oldBody, "append-github-section", new Date().toISOString());

db.prepare("UPDATE reports SET body_md=?, updated_at=? WHERE id=?")
  .run(newBody, new Date().toISOString(), report.id);

db.close();
console.log(`已更新日报 #${report.id}（${day}），原正文已存入 report_revisions`);
