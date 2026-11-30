/**
 * 抖音采集器
 * 运行：ego-browser nodejs < platforms/douyin/collector.js
 *
 * 数据来源：抖音创作者中心 → 内容管理 → 作品列表（卡片上直接带指标）
 * 产出：data/douyin.json
 */
const fs = await import("node:fs/promises");
const path = await import("node:path");
const crypto = await import("node:crypto");

const ROOT = "/Users/yimingliu/Documents/deepseek-harness/default-workspace/video-stats";
const ID = "douyin";
const URL_MANAGE = "https://creator.douyin.com/creator-micro/content/manage";

const num = (s) => {
  if (s == null) return null;
  const t = String(s).replace(/[,，\s]/g, "");
  const m = t.match(/^([\d.]+)(万|亿)?/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!isFinite(n)) return null;
  return Math.round(n * (m[2] === "亿" ? 1e8 : m[2] === "万" ? 1e4 : 1));
};
const secs = (t) => {
  if (!t) return 0;
  const p = String(t).split(":").map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + (p[1] || 0);
};
const hashId = (s) => "dy-" + crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);

const entry = (await listTaskSpaces()).find((s) => s.name === `videostats-${ID}`);
const task = entry ? await taskSpace(entry.id) : await taskSpace(`videostats-${ID}`);
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));

await page.goto(URL_MANAGE, { timeout: 60000, waitUntil: "domcontentloaded" }).catch((e) => console.log("goto:", e.message));
await page.waitForTimeout(9000);

// 登录态检查
const loggedIn = await page.evaluate(() => !/登录|扫码/.test(document.body.innerText.slice(0, 200)) && document.body.innerText.includes("内容管理"));
if (!loggedIn) {
  console.error("未登录或页面结构变化，采集中止");
  process.exit(2);
}

// 滚动加载全部作品
const countCards = () => page.evaluate(() => {
  const isCard = (el) => /video-card-/.test(String(el.className));
  return [...document.querySelectorAll("div")].filter((el) => isCard(el) && !isCard(el.parentElement || {}) && (el.innerText || "").includes("播放")).length;
});

let prev = -1, stale = 0;
for (let i = 0; i < 25; i++) {
  await page.evaluate(() => { const b = document.querySelector("[class*=list-scroll]"); if (b) b.scrollTop = b.scrollHeight; });
  await page.waitForTimeout(1500);
  const n = await countCards();
  if (n === prev) { stale++; if (stale >= 3) break; } else stale = 0;
  prev = n;
}

// 抽取卡片
const raw = await page.evaluate(() => {
  const isCard = (el) => /video-card-/.test(String(el.className));
  const cards = [...document.querySelectorAll("div")].filter((el) => isCard(el) && !isCard(el.parentElement || {}) && (el.innerText || "").includes("播放"));
  return cards.map((el) => {
    const txt = el.innerText || "";
    const lines = txt.split("\n").map((s) => s.trim()).filter(Boolean);
    const date = lines.find((l) => /^\d{4}年\d{1,2}月\d{1,2}日\s+\d{1,2}:\d{2}$/.test(l)) || null;
    const dateIdx = date ? lines.indexOf(date) : -1;
    const dur = lines.find((l) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(l)) || null;
    const title = (dateIdx > 0 ? lines.slice(0, dateIdx) : lines).filter((l) => l.length > 6 && !/^已发布|^审核|^编辑|^设置|^分享$|^删除/.test(l)).sort((a, b) => b.length - a.length)[0] || "";

    // 指标区：只在 metric-container 里取，避免和操作按钮重名
    const mc = el.querySelector("[class*=metric-container]");
    const metrics = {};
    if (mc) {
      for (const item of mc.querySelectorAll("[class*=metric-item]")) {
        const parts = (item.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
        if (parts.length >= 2 && !(parts[0] in metrics)) metrics[parts[0]] = parts[1];
      }
    }
    // 封面是 CSS background-image（带签名的 douyinpic 地址）
    let cover = null;
    const cands = [el, ...el.querySelectorAll("*")];
    for (const c of cands) {
      const bg = getComputedStyle(c).backgroundImage || "";
      const m = bg.match(/url\(["']?(https?:[^"')]+)["']?\)/);
      if (m && /douyinpic|byteimg/.test(m[1])) { cover = m[1]; break; }
    }
    return { title, date, dur, status: dateIdx >= 0 ? lines[dateIdx + 1] : null, metrics, cover };
  });
});

const videos = raw
  .filter((v) => v.title && v.metrics["播放"] != null)
  .map((v) => {
    const d = secs(v.dur);
    const views = num(v.metrics["播放"]) ?? 0;
    return {
      id: hashId(`${v.title}|${v.date}`),
      platform: ID,
      title: v.title,
      published_at: v.date ? v.date.replace(/年|月/g, "-").replace("日", "T").replace(/\s+/, "") : null,
      duration_s: d,
      type: d > 0 && d <= 60 ? "short" : "video",
      views,
      impressions: null,
      ctr: null,
      avg_view_s: null,
      likes: num(v.metrics["点赞"]),
      comments: num(v.metrics["评论"]),
      shares: num(v.metrics["分享"]),
      favorites: num(v.metrics["收藏"]),
      url: `https://www.douyin.com/search/${encodeURIComponent(v.title.slice(0, 40))}`,
      thumb_url: v.cover || null,
    };
  });

const totalViews = videos.reduce((a, v) => a + v.views, 0);

const payload = {
  platform: ID,
  label: "抖音",
  account: "明天无云",
  updated_at: new Date().toISOString(),
  period: "lifetime",
  followers: await (async () => {
    try {
      await page.goto("https://creator.douyin.com/creator-micro/home", { timeout: 45000, waitUntil: "domcontentloaded" });
      await page.waitForTimeout(6000);
      const n = await page.evaluate(() => {
        const t = document.body.innerText || "";
        const m = t.match(/([\d,.]+\s*万?)\s*粉丝/);
        return m ? m[1].replace(/,/g, "").trim() : null;
      });
      if (!n) return null;
      const v = n.includes("万") ? parseFloat(n) * 10000 : parseFloat(n);
      return Number.isFinite(v) ? Math.round(v) : null;
    } catch (e) { console.log("followers err:", String(e.message || e).slice(0, 60)); return null; }
  })(),
  totals: {
    views: totalViews,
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
console.log(JSON.stringify({ platform: ID, videos: videos.length, total_views: totalViews, top: videos.sort((a, b) => b.views - a.views)[0]?.title?.slice(0, 40) }, null, 1));
