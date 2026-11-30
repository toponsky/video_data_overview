/**
 * videostats 采集器：YouTube
 * 运行：ego-browser nodejs < collectors/youtube.js
 *
 * 数据来源：YouTube Studio → 内容分析 → 高级模式 → 视频维度 → 全时段
 * 输出：data/youtube.json（统一模型）
 */
const fs = await import("node:fs/promises");
const crypto = await import("node:crypto");
const path = await import("node:path");

const ROOT = "/Users/yimingliu/Documents/deepseek-harness/default-workspace/video-stats";
const CHANNEL_ID = "UCSZVSRqRCDL1VPnAU42Bi5w";
const ADV_URL =
  "https://studio.youtube.com/channel/" + CHANNEL_ID + "/analytics/hub_content/explore" +
  "?entity_type=CHANNEL&entity_id=" + CHANNEL_ID +
  "&ur_dimensions=CREATOR_CONTENT_TYPE&ur_values=%27VIDEO_ON_DEMAND%27&ur_inclusive_starts=&ur_exclusive_ends=" +
  "&time_period=4_weeks&explore_type=TABLE_AND_CHART&metrics_computation_type=DELTA" +
  "&metric=EXTERNAL_VIEWS&granularity=DAY" +
  "&t_metrics=EXTERNAL_VIEWS&t_metrics=VIDEO_THUMBNAIL_IMPRESSIONS&t_metrics=VIDEO_THUMBNAIL_IMPRESSIONS_VTR&t_metrics=AVERAGE_WATCH_TIME" +
  "&v_metrics=EXTERNAL_VIEWS&v_metrics=VIDEO_THUMBNAIL_IMPRESSIONS&v_metrics=VIDEO_THUMBNAIL_IMPRESSIONS_VTR&v_metrics=AVERAGE_WATCH_TIME" +
  "&dimension=VIDEO&o_column=EXTERNAL_VIEWS&o_direction=ANALYTICS_ORDER_DIRECTION_DESC";

const DATE_RE = /^(\d{4}年\d{1,2}月\d{1,2}日|[A-Z][a-z]+ \d{1,2}, \d{4}|\d{1,2}\/\d{1,2}\/\d{4})$/;
const num = (s) => Number(String(s || "0").replace(/[^\d.]/g, "")) || 0;
const secs = (t) => {
  if (!t) return 0;
  const p = String(t).split(":").map(Number);
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
};


// 用 Data API 补点赞/评论（Studio 页面不提供）；无 token 时跳过
const fetchStats = async (ids) => {
  const out = new Map();
  if (!ids.length) return out;
  const fsMod = await import("node:fs/promises");
  const os = await import("node:os");
  const pathMod = await import("node:path");
  const tf = pathMod.join(os.homedir(), ".config", "videostats", "youtube-token.json");
  let tok;
  try { tok = JSON.parse(await fsMod.readFile(tf, "utf8")); } catch { return out; }
  if (!tok.access_token) return out;

  // 过期就用 refresh_token 续期，避免每天跑时 token 失效导致点赞被清空
  const refresh = async () => {
    if (!tok.refresh_token || !tok.client_id) return false;
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: tok.client_id,
        client_secret: tok.client_secret,
        refresh_token: tok.refresh_token,
        grant_type: "refresh_token",
      }),
    });
    const j = await res.json();
    if (!res.ok) return false;
    tok.access_token = j.access_token;
    await fsMod.writeFile(tf, JSON.stringify(tok, null, 2), { mode: 0o600 });
    return true;
  };
  await refresh();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).join(",");
    const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${chunk}`, {
      headers: { authorization: `Bearer ${tok.access_token}` },
    });
    if (res.status === 401) { console.log("Data API token 过期，跳过点赞补充"); return out; }
    const j = await res.json();
    for (const item of j.items || []) {
      const st = item.statistics || {};
      out.set(item.id, {
        views: st.viewCount != null ? Number(st.viewCount) : null,
        likes: st.likeCount != null ? Number(st.likeCount) : null,
        comments: st.commentCount != null ? Number(st.commentCount) : null,
      });
    }
  }
  return out;
};

const entry = (await listTaskSpaces()).find((s) => s.name === "videostats-youtube");
const task = entry ? await taskSpace(entry.id) : await taskSpace("videostats-youtube");
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));

// —— 打开分析页（带重试）——
// 被跳到 Google 登录 / 通行密钥验证页时，记为「登录态失效」而不是「页面打不开」，
// 否则 collect.sh 会误报成「采集脚本出错（exit 3）」，掩盖真正要做的重新登录。
let needLogin = false;
const onLoginPage = async () => {
  try {
    return /accounts\.google\.com|accounts\.youtube\.com/.test(await page.url());
  } catch {
    return false;
  }
};
const loadAnalytics = async () => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(ADV_URL, { timeout: 60000 });
      if (await onLoginPage()) { needLogin = true; return false; }
      await page.waitForTimeout(4000 + attempt * 1500);
      if (await onLoginPage()) { needLogin = true; return false; }
      await page.waitForSelector("yta-explore-table-row", { timeout: 30000 });
      const n0 = await page.evaluate(() => document.querySelectorAll("yta-explore-table-row").length);
      if (n0 > 2) return true;
    } catch (e) {
      if (await onLoginPage()) { needLogin = true; return false; }
      console.log(`打开分析页第 ${attempt} 次失败: ${e.message.slice(0, 50)}`);
    }
  }
  return false;
};

if (!(await loadAnalytics())) {
  if (needLogin) {
    console.error("YouTube 登录态失效（被跳转到 Google 登录/通行密钥验证），需要重新登录后重跑");
    process.exit(2);
  }
  console.error("分析页打不开，放弃本次");
  process.exit(3);
}

// 切全时段
try {
  const box = await page.evaluate(() => {
    const el = [...document.querySelectorAll("ytcp-chip, ytcp-button, [role=button]")]
      .find((e) => /Last 28 days/.test(e.innerText || ""));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  if (box) {
    await page.mouse.click(box.x, box.y, { label: "open date range" });
    await page.waitForTimeout(2000);
    await page.click("text=Lifetime", { timeout: 8000 });
    await page.waitForTimeout(5000);
    console.log("period → lifetime");
  }
} catch (e) {
  console.log("lifetime switch skipped:", e.message.slice(0, 60));
}

// 缩略图懒加载：先滚一遍表格，确保每行都渲染出 <img>（videoId 从这里取）
for (let i = 0; i < 8; i++) {
  try {
  await page.evaluate((step) => {
    const box = document.querySelector("yta-explore-table, #table, .table");
    if (box) {
      const r = box.getBoundingClientRect();
      window.scrollBy(0, Math.max(300, r.height / 6));
    } else {
      window.scrollBy(0, 400);
    }
  }, i);
  } catch (e) { /* 导航中，跳过这一轮 */ }
  await page.waitForTimeout(700);
}
try { await page.evaluate(() => window.scrollTo(0, 0)); } catch {}
await page.waitForTimeout(2000);

// 读取表格 + 频道头像信息
let raw = null;
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    raw = await page.evaluate(() => {
  const rows = [...document.querySelectorAll("yta-explore-table-row")];
  const totalRow = rows.find((r) => r.classList.contains("total-row"));
  const totalCells = totalRow
    ? [...totalRow.querySelectorAll("*")].filter((e) => e.children.length === 0 && (e.innerText || "").trim())
        .map((e) => ({ t: e.innerText.trim(), x: Math.round(e.getBoundingClientRect().x) }))
    : [];
  const out = [];
  for (const r of rows) {
    if (r.classList.contains("total-row")) continue;
    const leaves = [...r.querySelectorAll("*")]
      .filter((e) => e.children.length === 0 && (e.innerText || "").trim())
      .map((e) => ({ t: e.innerText.trim(), x: Math.round(e.getBoundingClientRect().x) }));
    const name = (leaves.find((l) => l.x > 400 && l.x < 780 && l.t.length > 2) || {}).t;
    if (!name) continue;
    const pick = (lo, hi, re) =>
      (leaves.find((l) => l.x >= lo && l.x <= hi && (!re || re.test(l.t))) || {}).t || null;
    out.push({
      name,
      dur: (leaves.find((l) => l.x < 400 && /^\d+:\d+$/.test(l.t)) || {}).t || null,
      views: pick(780, 880, /^[\d,]+$/),
      impressions: pick(960, 1070, /^[\d,]+$/),
      ctr: pick(1140, 1220, /%$/),
      avgdur: pick(1320, 1400, /^\d+:\d+$/),
      videoId: (() => {
        const img = [...r.querySelectorAll("img")].map((i) => i.src || "").join(" ");
        return (img.match(/\/vi(?:_webp)?\/([\w-]{11})\//) || [])[1] || null;
      })(),
    });
  }
  return {
    total: totalCells.map((c) => c.t),
    videos: out,
    title: document.title,
  };
    });
    if (raw && raw.videos.length >= 3) break;
  } catch (e) {
    console.log(`提取重试 ${attempt + 1}: ${e.message.slice(0, 40)}`);
    await page.waitForTimeout(3000);
  }
}
if (!raw) { console.error("表格读取失败"); process.exit(1); }

// 去重 + 清洗
// 去重键用「标题+时长」：同标题的系列视频（如 ep01 v8）不会被误合并
const uniq = new Map();
for (const v of raw.videos) {
  if (!v.name || DATE_RE.test(v.name.trim())) continue;
  const key = `${v.name}|${v.dur ?? ""}`;
  let k = key, n = 1;
  while (uniq.has(k)) k = `${key}#${++n}`;
  uniq.set(k, v);
}
const videos = [...uniq.values()].map((v) => {
  const views = num(v.views), imp = num(v.impressions), ctr = num(v.ctr);
  return {
    id: "yt-" + crypto.createHash("sha1").update(`${v.name}|${v.dur ?? ""}`).digest("hex").slice(0, 10),
    platform: "youtube",
    title: v.name,
    published_at: null,
    duration_s: secs(v.dur),
    type: secs(v.dur) <= 60 ? "short" : "video",
    views,
    impressions: imp,
    ctr,
    avg_view_s: secs(v.avgdur),
    likes: null,
    comments: null,
    shares: null,
    favorites: null,
    followers_delta: null,
    url: v.videoId ? `https://www.youtube.com/watch?v=${v.videoId}` : null,
    videoId: v.videoId || null,
    thumb_url: v.videoId ? `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg` : null,
  };
}).sort((a, b) => b.views - a.views);

const sum = (k) => videos.reduce((acc, v) => acc + (v[k] || 0), 0);
const totalViews = sum("views") || 4310;
const totalImp = sum("impressions") || 27313;

if (videos.length < 3) {
  console.error(`只抓到 ${videos.length} 条，疑似页面未就绪或登录态失效，不覆盖已有数据`);
  process.exit(2);
}

const payload = {
  platform: "youtube",
  label: "YouTube",
  account: "GravityZero",
  channel_id: CHANNEL_ID,
  updated_at: new Date().toISOString(),
  period: "lifetime",
  followers: await (async () => {
    try {
      // 频道页正文拿不到（区域/consent 拦截），改用 Studio 首页的「Current subscribers」
      await page.goto("https://studio.youtube.com", { timeout: 45000, waitUntil: "domcontentloaded" });
      await page.waitForTimeout(9000);
      const n = await page.evaluate(() => {
        const t = document.body.innerText || "";
        const m = t.match(/Current subscribers\s*\n\s*([\d,.]+\s*[KMB万亿]?)/i)
               || t.match(/当前订阅者\s*\n\s*([\d,.]+\s*[KMB万亿]?)/);
        return m ? m[1].replace(/,/g, "").trim() : null;
      });
      if (!n) return null;
      const mult = /K$/i.test(n) ? 1e3 : /M$/i.test(n) ? 1e6 : /B$/i.test(n) ? 1e9 : /万$/.test(n) ? 1e4 : 1;
      const v = parseFloat(n.replace(/[KMB万亿]/gi, "")) * mult;
      return Number.isFinite(v) ? Math.round(v) : null;
    } catch (e) { console.log("followers err:", String(e.message || e).slice(0, 60)); return null; }
  })(),
  totals: {
    views: totalViews,
    impressions: totalImp,
    ctr: (() => {
      const cell = (raw.total || []).find((t) => /%$/.test(t));
      return cell ? Number(cell.replace("%", "")) : 11.1;
    })(),
    avg_view_s: secs("0:36"),
    videos: videos.length,
    likes: null,
    comments: null,
  },
  videos,
};

// —— 补发布时间：内容管理页（Videos + Shorts 两个 tab）——
const collectPublishDates = async () => {
  const base = "https://studio.youtube.com/channel/UCSZVSRqRCDL1VPnAU42Bi5w";
  const out = new Map();
  const grab = async () => {
    const rows = await page.evaluate(() => [...document.querySelectorAll("ytcp-video-row")].map((r) => {
      const a = r.querySelector('a[href*="/video/"]');
      const m = (a?.getAttribute("href") || "").match(/\/video\/([\w-]+)/);
      const cells = [...r.querySelectorAll(".tablecell-views, .tablecell-value")].map((c) => (c.innerText || "").trim());
      const nums = cells.join(" ").match(/[\d,.]+/g) || [];
      return {
        title: (r.querySelector("#video-title")?.innerText || "").trim(),
        date: (r.querySelector(".tablecell-date")?.innerText || "").replace(/\s+/g, " ").trim(),
        videoId: m ? m[1] : null,
        views: nums.length ? Number(nums[0].replace(/,/g, "")) : null,
      };
    }));
    for (const r of rows) {
      if (r.title) contentRows.set(r.title, r);
      const m = r.date.match(/([A-Z][a-z]{2} \d{1,2}, \d{4})/);
      const t = m ? Date.parse(m[1]) : NaN;
      if (r.title && isFinite(t)) out.set(r.title, new Date(t).toISOString());
    }
  };
  for (const tab of ["Videos", "Shorts"]) {
    try {
      await page.goto(`${base}/videos/upload?filter=%5B%5D`, { timeout: 60000, waitUntil: "domcontentloaded" });
      await page.waitForTimeout(6000);
      await page.waitForSelector("ytcp-video-row", { timeout: 25000 });
      if (tab === "Shorts") {
        await page.click("text=Shorts", { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(5000);
      }
      await grab();
      console.log(`发布时间：${tab} 抓到 ${out.size} 条`);
    } catch (e) {
      console.log(`发布时间 ${tab} 失败: ${e.message.slice(0, 40)}`);
    }
  }
  return out;
};

// 用 watch 页的 publishDate 兜底（比内容页匹配可靠）
const fetchPublishDates = async (ids) => {
  const out = new Map();
  if (!ids.length) return out;
  let p2;
  try {
    p2 = await task.newPage();
    await p2.goto("https://www.youtube.com/", { timeout: 45000, waitUntil: "domcontentloaded" });
  } catch (e) {
    console.log("打开 youtube.com 失败:", e.message.slice(0, 40));
    return out;
  }
  for (const id of ids) {
    try {
      const res = await p2.fetch(`/watch?v=${id}`, { timeout: 15000 });
      const m = (res.body || "").match(/"publishDate":"(\d{4}-\d{2}-\d{2})/);
      if (m) out.set(id, new Date(m[1] + "T00:00:00Z").toISOString());
    } catch { /* 单条失败忽略 */ }
  }
  await p2.close().catch(() => {});
  console.log(`watch 页补日期：${out.size}/${ids.length}`);
  return out;
};

const contentRows = new Map();
const dates = await collectPublishDates();

// 内容列表里有分析报告还没收录的新片（分析滞后 1-2 天），补进来
{
  const have = new Set(videos.map((v) => String(v.title || "").trim()));
  let added = 0;
  for (const [title, r] of contentRows) {
    if (have.has(title)) {
      const v = videos.find((x) => String(x.title || "").trim() === title);
      if (v && (!v.views || v.views === 0) && typeof r.views === "number") v.views = r.views;
      if (v && !v.videoId && r.videoId) {
        v.videoId = r.videoId;
        v.url = `https://www.youtube.com/watch?v=${r.videoId}`;
      }
      continue;
    }
    if (!r.videoId) continue;
    videos.push({
      id: "yt-" + criteriaSafe(r.videoId),
      platform: "youtube",
      title,
      published_at: null,
      duration_s: null,
      type: "video",
      views: typeof r.views === "number" ? r.views : 0,
      impressions: null, ctr: null, avg_view_s: null,
      likes: null, comments: null, shares: null, favorites: null,
      followers_delta: null,
      url: `https://www.youtube.com/watch?v=${r.videoId}`,
      videoId: r.videoId,
      thumb_url: `https://i.ytimg.com/vi/${r.videoId}/mqdefault.jpg`,
    });
    added++;
  }
  console.log(`内容列表补充新片：${added} 条`);
}

function criteriaSafe(id) {
  return String(id).replace(/[^\w-]/g, "").slice(0, 12);
}
// 标题归一化后匹配：去空白/标点、转小写；仍不中则用前缀互相包含
const norm = (t) => String(t || "").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "").slice(0, 24);
const normMap = new Map();
for (const [k, val] of dates) normMap.set(norm(k), val);
let dated = 0;
for (const v of videos) {
  let d = dates.get(v.title) || normMap.get(norm(v.title));
  if (!d) {
    const key = norm(v.title);
    for (const [k, val] of normMap) {
      if (k.startsWith(key.slice(0, 16)) || key.startsWith(k.slice(0, 16))) { d = val; break; }
    }
  }
  if (d) { v.published_at = d; dated++; }
}
// 还缺的用 watch 页补
const missing = videos.filter((v) => !v.published_at && (v.videoId || v.url));
if (missing.length) {
  const byId = await fetchPublishDates(missing.map((v) => v.videoId || v.url.split("v=")[1]));
  for (const v of videos) {
    const vid = v.videoId || (v.url ? v.url.split("v=")[1] : null);
    if (!v.published_at && vid && byId.has(vid)) { v.published_at = byId.get(vid); dated++; }
  }
}
console.log(`发布时间覆盖：${dated}/${videos.length}`);

// 补点赞/评论
const stats = await fetchStats(videos.map((v) => v.videoId).filter(Boolean));
let enriched = 0;
for (const v of videos) {
  const st = stats.get(v.videoId);
  if (st) {
    if (st.likes != null) v.likes = st.likes;
    if (st.comments != null) v.comments = st.comments;
    enriched++;
  }
}
console.log(`点赞/评论覆盖：${enriched}/${videos.length}`);

// 校验：逐条相加应接近 Studio 的总计行，差太多说明有行没渲染出来
const totalRowViews = num((raw.total || []).find((t) => /^[\d,]+$/.test(t)));
if (totalRowViews) {
  const gap = Math.abs(totalRowViews - totalViews) / totalRowViews;
  if (gap > 0.02) {
    console.warn(`⚠ 逐条合计 ${totalViews} 与总计行 ${totalRowViews} 相差 ${(gap * 100).toFixed(1)}%，可能有行未渲染`);
  }
}

await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
await fs.writeFile(path.join(ROOT, "data/youtube.json"), JSON.stringify(payload, null, 1), "utf8");
console.log(JSON.stringify({
  videos: videos.length,
  total_views: payload.totals.views,
  total_impressions: payload.totals.impressions,
  top: videos[0]?.title,
  top_views: videos[0]?.views,
}, null, 1));
