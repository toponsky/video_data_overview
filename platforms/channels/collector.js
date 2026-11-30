/**
 * 视频号采集器
 * 运行：ego-browser nodejs < platforms/channels/collector.js
 *
 * 难点：
 *  1. 微前端（wujie），真实 DOM 在 <wujie-app> 的 shadowRoot 里
 *  2. 列表分页，每页 20 条，要主动点分页
 *  3. 视频 ID 在每条「⋯」弹层里，必须用真实鼠标点击才会展开；
 *     弹层与卡片按索引一一对应（popovers[i] ↔ items[i]）
 *  4. 取 ID 靠拦截 navigator.clipboard.writeText，不读取用户剪贴板
 */
const fs = await import("node:fs/promises");
const path = await import("node:path");
const crypto = await import("node:crypto");

const ROOT = "/Users/yimingliu/Documents/deepseek-harness/default-workspace/video-stats";
const ID = "channels";
const URL_LIST = "https://channels.weixin.qq.com/platform/post/list";

const num = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/[,，\s]/g, "");
  const m = t.match(/^([\d.]+)(万|亿)?/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return isFinite(n) ? Math.round(n * (m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1)) : null;
};
const hashId = (s) => "wx-" + crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);

const entry = (await listTaskSpaces()).find((s) => s.name === "videostats-channels");
const task = entry ? await taskSpace(entry.id) : await taskSpace("videostats-channels");
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));

await page.goto(URL_LIST, { timeout: 60000, waitUntil: "domcontentloaded" }).catch((e) => console.log("goto:", e.message));
await page.waitForTimeout(6000);
await page.waitForFunction(
  () => (document.querySelector("wujie-app")?.shadowRoot?.querySelectorAll(".post-feed-item").length || 0) > 0,
  undefined,
  { timeout: 40000 },
).catch(() => {});

const loggedIn = await page.evaluate(() => !/短信登录|扫码登录/.test(document.body.innerText));
if (!loggedIn) { console.error("未登录"); process.exit(2); }

/* ---------- 抓一页：卡片数据 ---------- */
const extractPage = () => page.evaluate(() => {
  const root = document.querySelector("wujie-app")?.shadowRoot;
  if (!root) return { items: [], pages: 1 };
  const items = [...root.querySelectorAll(".post-feed-item")].map((el) => {
    const lines = (el.querySelector(".center-info")?.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    const notDate = lines.filter((l) => !/^\d{4}年\d{1,2}月\d{1,2}日/.test(l) && l.length > 4);
    const title = (el.querySelector(".post-title")?.innerText || "").trim()
      || notDate.sort((a, b) => b.length - a.length)[0] || "";
    const time = (el.querySelector(".post-time")?.innerText || "").trim();
    const nums = (el.querySelector(".post-data")?.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    return { title, time, nums };
  });
  const pages = root.querySelectorAll(".weui-desktop-pagination__num").length || 1;
  return { items, pages };
});

/* ---------- 抓一页：视频 ID（真实鼠标点「⋯」+ 拦截剪贴板） ---------- */
const captureIds = async () => {
  await page.evaluate(() => {
    window.__copied = [];
    if (navigator.clipboard) {
      navigator.clipboard.writeText = async (t) => { window.__copied.push(String(t)); };
    }
  });

  const n = await page.evaluate(() => document.querySelector("wujie-app")?.shadowRoot?.querySelectorAll(".post-feed-item").length || 0);
  const ids = [];

  for (let i = 0; i < n; i++) {
    // 滚到可见，再取「⋯」坐标
    const pt = await page.evaluate((idx) => {
      const root = document.querySelector("wujie-app")?.shadowRoot;
      const item = root?.querySelectorAll(".post-feed-item")[idx];
      if (!item) return null;
      item.scrollIntoView({ block: "center" });
      const more = item.querySelector(".more-action");
      if (!more) return null;
      const b = more.getBoundingClientRect();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    }, i);
    if (!pt) { ids.push(null); continue; }

    await page.waitForTimeout(350);
    await page.mouse.click(pt.x, pt.y, { label: "打开作品菜单" });
    await page.waitForTimeout(450);

    const ok = await page.evaluate((idx) => {
      window.__copied = [];
      const root = document.querySelector("wujie-app")?.shadowRoot;
      const pops = root.querySelectorAll(".weui-desktop-popover");
      // 弹层与卡片索引对齐；兜底取当前可见的那个
      const pop = pops[idx] || [...pops].find((p) => p.getBoundingClientRect().height > 0);
      if (!pop) return false;
      const el = [...pop.querySelectorAll("*")].find((e) => e.children.length === 0 && /复制视频ID/.test((e.innerText || "").trim()));
      if (!el) return false;
      el.click();
      return true;
    }, i);

    await page.waitForTimeout(300);
    const vals = await page.evaluate(() => window.__copied || []);
    ids.push(vals.find((v) => /^export\//.test(v)) || vals[0] || null);

    await page.keyboard.press("Escape");
    await page.waitForTimeout(220);
  }
  return ids;
};

/* ---------- 逐页采集 ---------- */
const all = new Map();
let pageNo = 1;
let totalPages = 1;

while (pageNo <= totalPages && pageNo <= 10) {
  const cur = await extractPage();
  totalPages = Math.max(cur.pages, 1);
  const ids = await captureIds();

  let added = 0;
  cur.items.forEach((it, i) => {
    const key = it.title + it.time;
    if (all.has(key)) return;
    all.set(key, { ...it, vid: ids[i] });
    added++;
  });
  console.log(`page ${pageNo}: 卡片 ${cur.items.length}，新 ${added}，累计 ${all.size}，抓到ID ${ids.filter(Boolean).length}`);

  if (pageNo >= totalPages) break;
  const clicked = await page.evaluate((next) => {
    const root = document.querySelector("wujie-app")?.shadowRoot;
    const el = [...root.querySelectorAll(".weui-desktop-pagination__num")].find((e) => e.textContent.trim() === String(next));
    if (!el) return false;
    el.click();
    return true;
  }, pageNo + 1);
  if (!clicked) break;
  await page.waitForTimeout(3500);
  pageNo++;
}

// 卡片上的时间偶尔混入 "已声明原创" 之类的徽标文字，只取第一个日期时间
const normDate = (raw) => {
  if (!raw) return null;
  const s = String(raw).replace(/\s+/g, " ");
  const m = s.match(/(\d{4})[年\-/](\d{1,2})[月\-/](\d{1,2})日?[ T]?(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:${mi}:00`;
};

const videos = [...all.values()]
  .filter((v) => v.nums.length >= 2)
  .map((v) => {
    const [views, likes, comments, shares] = v.nums.map(num);
    const exportId = v.vid ? v.vid.replace(/^export\//, "") : null;
    return {
      id: exportId || hashId(v.title + v.time),
      platform: ID,
      title: v.title || `（无描述视频）· ${(v.time || "").slice(5, 16)}`,
      published_at: normDate(v.time),
      duration_s: 0,
      type: "video",
      views: views ?? 0,
      impressions: null, ctr: null, avg_view_s: null,
      likes: likes ?? null,
      comments: comments ?? null,
      shares: shares ?? null,
      favorites: null,
      url: null,
    };
  });

if (videos.length < 3) {
  console.error(`只抓到 ${videos.length} 条，不覆盖已有数据`);
  process.exit(2);
}

const withId = videos.filter((v) => !v.id.startsWith("wx-")).length;
console.log(`视频号 ID 覆盖：${withId}/${videos.length}`);

const payload = {
  platform: ID, label: "视频号", account: "明天无云",
  updated_at: new Date().toISOString(), period: "lifetime", followers: null,
  totals: {
    views: videos.reduce((a, v) => a + v.views, 0),
    videos: videos.length,
    impressions: null, ctr: null, avg_view_s: null,
    likes: videos.reduce((a, v) => a + (v.likes || 0), 0),
    comments: videos.reduce((a, v) => a + (v.comments || 0), 0),
  },
  videos,
};

await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
await fs.writeFile(path.join(ROOT, "data", `${ID}.json`), JSON.stringify(payload, null, 1), "utf8");
console.log(JSON.stringify({ platform: ID, videos: videos.length, with_id: withId, total_views: payload.totals.views }, null, 1));
