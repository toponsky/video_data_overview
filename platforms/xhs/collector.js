/**
 * 小红书采集器
 * 运行：ego-browser nodejs < platforms/xhs/collector.js
 *
 * 数据来源：创作服务平台 → 笔记管理（creator.rednote.com / creator.xiaohongshu.com）
 * 说明：卡片上 5 个指标无文字标签，按小红书创作者后台的固定顺序解析：
 *       观看 / 点赞 / 收藏 / 评论 / 分享
 * 产出：data/xhs.json
 */
const fs = await import("node:fs/promises");
const path = await import("node:path");

const ROOT = "/Users/yimingliu/Documents/deepseek-harness/default-workspace/video-stats";
const ID = "xhs";
const URL_LIST = "https://creator.rednote.com/new/note-manager";

const num = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/[,，\s]/g, "");
  const m = t.match(/^([\d.]+)(万|亿)?/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return isFinite(n) ? Math.round(n * (m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1)) : null;
};
// "2026/11/24 17:38" → "2026-11-24T17:38:00"
const normDate = (raw) => {
  if (!raw) return null;
  const m = String(raw).match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00"] = m;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${mi}:00`;
};
const secs = (t) => {
  if (!t) return 0;
  const p = String(t).split(":").map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + (p[1] || 0);
};

const entry = (await listTaskSpaces()).find((s) => s.name === "xhs-collector");
const task = entry ? await taskSpace(entry.id) : await taskSpace("xhs-collector");
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));

await page.goto(URL_LIST, { timeout: 60000, waitUntil: "domcontentloaded" }).catch((e) => console.log("goto:", e.message));
await page.waitForTimeout(7000);

const loggedIn = await page.evaluate(() => !/短信登录/.test(document.body.innerText));
if (!loggedIn) {
  console.error("未登录，采集中止（先在 ego 窗口里登录创作服务平台）");
  process.exit(2);
}

const countCards = () => page.evaluate(() => document.querySelectorAll(".note-card").length);
let prev = -1, stale = 0;
for (let i = 0; i < 45; i++) {
  // 列表是「滚到底 + 加载更多按钮」的组合：滚到底只会出 30 条，之后必须点按钮
  const clicked = await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll("div")].filter((d) => d.scrollHeight > d.clientHeight + 80 && d.clientHeight > 200);
    for (const d of scrollers) d.scrollTop = d.scrollHeight;
    window.scrollTo(0, document.body.scrollHeight);
    const btn = [...document.querySelectorAll("div, button, span")]
      .filter((e) => e.children.length === 0 && (e.textContent || "").trim() === "加载更多")
      .pop();
    if (btn) { btn.click(); return true; }
    return false;
  });
  await page.waitForTimeout(clicked ? 1800 : 1200);
  const n = await countCards();
  if (n === prev) { stale++; if (stale >= 3) break; } else stale = 0;
  prev = n;
  if (n >= 130) break;
}
console.log(`列表加载完成：${prev} 张卡片`);

const raw = await page.evaluate(() => {
  return [...document.querySelectorAll(".note-card")].map((card) => {
    const lines = (card.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    // 后台日期格式为 2026/11/24 17:38（也见过 2026-11-24 17:38）
    const dateIdx = lines.findIndex((l) => /^\d{4}[-/]\d{1,2}[-/]\d{1,2}( \d{1,2}:\d{2})?$/.test(l));
    const stats = [...card.querySelectorAll(".note-card__stat")].map((s) => (s.innerText || "").trim());
    const impression = card.getAttribute("data-impression") || "";
    const noteId = (impression.match(/"noteId":"([0-9a-f]+)"/) || [])[1] || null;
    const cover = (card.querySelector("img")?.currentSrc || card.querySelector("img")?.src || null);
    return {
      noteId,
      cover,
      dur: /^\d{1,2}:\d{2}(:\d{2})?$/.test(lines[0] || "") ? lines[0] : null,
      title: dateIdx > 0 ? lines[dateIdx - 1] : (lines.find((l) => l.length > 6) || ""),
      date: dateIdx >= 0 ? lines[dateIdx] : null,
      stats,
    };
  });
});

if (raw.length < 3) {
  console.error(`只抓到 ${raw.length} 条，疑似未登录或页面变化，不覆盖已有数据`);
  process.exit(2);
}

const videos = raw.map((r, i) => {
  // 后台五个数字的真实顺序：观看 / 收藏 / 点赞 / 评论 / 分享
  const [views, favs, likes, comments, shares] = r.stats.map(num);
  return {
    id: r.noteId || `xhs-${i + 1}`,
    platform: ID,
    title: r.title || `（无标题）· ${r.date || ""}`,
    published_at: normDate(r.date),
    duration_s: secs(r.dur),
    type: secs(r.dur) > 0 && secs(r.dur) <= 60 ? "short" : "video",
    views: views ?? 0,
    impressions: null,          // 单篇曝光不在列表里，只有账号级
    ctr: null,
    avg_view_s: null,
    likes: likes ?? null,
    comments: comments ?? null,
    shares: shares ?? null,
    favorites: favs ?? null,
    url: r.noteId ? `https://www.xiaohongshu.com/explore/${r.noteId}` : null,
    thumb_url: r.cover || null,
  };
});

const payload = {
  platform: ID,
  label: "小红书",
  account: "明天无云",
  updated_at: new Date().toISOString(),
  period: "lifetime",
  followers: await (async () => {
    try {
      await page.goto("https://creator.rednote.com/new/home", { timeout: 45000, waitUntil: "domcontentloaded" });
      await page.waitForTimeout(5000);
      const n = await page.evaluate(() => {
        const t = document.body.innerText || "";
        const m = t.match(/([\d,.]+\s*万?)\s*\n?\s*粉丝/);
        return m ? m[1].replace(/,/g, "").trim() : null;
      });
      if (!n) return null;
      const v = n.includes("万") ? parseFloat(n) * 10000 : parseFloat(n);
      return Number.isFinite(v) ? Math.round(v) : null;
    } catch (e) { console.log("followers err:", String(e.message || e).slice(0, 60)); return null; }
  })(),
  totals: {
    views: videos.reduce((a, v) => a + v.views, 0),
    videos: videos.length,
    impressions: null,
    ctr: null,
    avg_view_s: null,
    likes: videos.reduce((a, v) => a + (v.likes || 0), 0),
    comments: videos.reduce((a, v) => a + (v.comments || 0), 0),
  },
  videos,
};

await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
await fs.writeFile(path.join(ROOT, "data", `${ID}.json`), JSON.stringify(payload, null, 1), "utf8");
console.log(JSON.stringify({ platform: ID, videos: videos.length, total_views: payload.totals.views }, null, 1));
