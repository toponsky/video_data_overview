/**
 * 采集器模板
 *
 * 复制本目录为 platforms/<你的平台id>/，改 platform.json 的 id / label / color / capabilities，
 * 然后运行：ego-browser nodejs < platforms/<id>/collector.js
 *
 * 约定（必须遵守，否则站点会报数据错误）：
 *  1. 必须写出 data/<id>.json
 *  2. videos[].id / title / views 必填，其余字段可缺省为 null
 *  3. 数值单位：时长用秒（duration_s / avg_view_s），比率用百分数（ctr: 11.1 表示 11.1%）
 *  4. 字段含义见 schema/platform-data.schema.json
 */
const fs = await import("node:fs/promises");
const path = await import("node:path");

const ID = "example"; // ← 改成你的平台 id（与目录名、platform.json 的 id 一致）
const ROOT = "/Users/yimingliu/Documents/deepseek-harness/default-workspace/video-stats";

// 1. 用已登录的浏览器抓数据
const entry = (await listTaskSpaces()).find((s) => s.name === `videostats-${ID}`);
const task = entry ? await taskSpace(entry.id) : await taskSpace(`videostats-${ID}`);
const page = (await task.pages())[0] ?? (await task.adopt((await task.tabs())[0].page));
await page.goto("https://example.com/dashboard", { timeout: 45000 });
await page.waitForTimeout(6000);

const rows = await page.evaluate(() => {
  // 例：从表格里抓
  return [...document.querySelectorAll("table tr")].slice(1).map((tr) => {
    const c = [...tr.querySelectorAll("td")].map((td) => td.innerText.trim());
    return { title: c[0], views: Number(String(c[1]).replace(/[^\d]/g, "")) };
  });
});

// 2. 映射到统一模型（缺的字段给 null，不要瞎补 0）
const videos = rows.map((r, i) => ({
  id: `${ID}-${i + 1}`,
  platform: ID,
  title: r.title,
  published_at: null,
  duration_s: 0,
  type: "video",
  views: r.views,
  impressions: null,
  ctr: null,
  avg_view_s: null,
  likes: null,
  comments: null,
  shares: null,
  favorites: null,
}));

// 3. 落盘
const payload = {
  platform: ID,
  label: "示例平台",
  account: "账号名",
  updated_at: new Date().toISOString(),
  period: "lifetime",
  followers: null,
  totals: {
    views: videos.reduce((a, v) => a + v.views, 0),
    videos: videos.length,
    impressions: null, ctr: null, likes: null, comments: null,
  },
  videos,
};

await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
await fs.writeFile(path.join(ROOT, "data", `${ID}.json`), JSON.stringify(payload, null, 1), "utf8");
console.log(JSON.stringify({ platform: ID, videos: videos.length, views: payload.totals.views }));
