/**
 * 抓 GitHub 上「视频 / 语音 / 一人公司 / 短剧 / 审查」方向的热门项目
 * 口径：近 30 天有更新 + 按 star 排序，每类取前 N
 * 运行：node scripts/github-skills.mjs [--days 30] [--top 5]
 *
 * 未认证时 GitHub 搜索限额 10 次/分钟，这里每天只发 5 次。
 */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const DB = process.env.PULSE_DB || "/opt/videostats/data/videostats.db";
const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const DAYS = Number(arg("--days", "30"));
const TOP = Number(arg("--top", "5"));

// 近 30 天活跃：GitHub 搜索支持 pushed:>YYYY-MM-DD
const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);

const CATEGORIES = [
  { key: "drama", label: "短剧", q: `短剧 pushed:>${since} stars:>20` },
  { key: "video", label: "视频制作", q: `video generation pushed:>${since} stars:>200` },
  { key: "voice", label: "语音 / 配音", q: `tts voice pushed:>${since} stars:>200` },
  { key: "solo", label: "一人公司", q: `solopreneur OR "one person company" pushed:>${since} stars:>50` },
  { key: "review", label: "AI 审查", q: `content moderation pushed:>${since} stars:>50` },
];

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin" }).format(new Date());

async function search(q) {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${TOP}`;
  const res = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": "videostats-github-skills",
    },
  });
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get("x-ratelimit-reset");
    throw new Error(`限流 ${res.status}，重置时间 ${reset ? new Date(Number(reset) * 1000).toISOString() : "未知"}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.items ?? []).map((r, i) => ({
    category: null, // 后面填
    repo: r.full_name,
    stars: r.stargazers_count ?? 0,
    lang: r.language ?? null,
    pushed_at: (r.pushed_at ?? "").slice(0, 10),
    description: (r.description ?? "").replace(/\s+/g, " ").slice(0, 180),
    url: r.html_url,
    rank: i + 1,
  }));
}

const db = new DatabaseSync(DB);
db.exec(`
CREATE TABLE IF NOT EXISTS github_skills (
  day         TEXT NOT NULL,
  category    TEXT NOT NULL,
  cat_label   TEXT,
  rank        INTEGER NOT NULL,
  repo        TEXT NOT NULL,
  stars       INTEGER NOT NULL,
  lang        TEXT,
  pushed_at   TEXT,
  description TEXT,
  url         TEXT,
  fetched_at  TEXT NOT NULL,
  PRIMARY KEY (day, category, repo)
);
CREATE INDEX IF NOT EXISTS idx_gh_day ON github_skills(day, category, rank);
`);

const fetchedAt = new Date().toISOString();
const insert = db.prepare(`
  INSERT OR REPLACE INTO github_skills (day, category, cat_label, rank, repo, stars, lang, pushed_at, description, url, fetched_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)
`);

// 当天重跑时先清掉，保证幂等
db.prepare("DELETE FROM github_skills WHERE day=?").run(today);

let total = 0;
for (const c of CATEGORIES) {
  try {
    const items = await search(c.q);
    for (const it of items) {
      insert.run(today, c.key, c.label, it.rank, it.repo, it.stars, it.lang, it.pushed_at, it.description, it.url, fetchedAt);
      total++;
    }
    console.log(`${c.label.padEnd(6)} 抓到 ${items.length} 条`);
  } catch (e) {
    console.error(`${c.label}: ${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 1200)); // 搜索接口 10 次/分钟，留余量
}

db.close();
console.log(`完成：${today} 写入 ${total} 条`);
if (total === 0) process.exit(2);
