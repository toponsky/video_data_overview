/**
 * 下载封面图到本地，避免平台签名 URL 过期 / 防盗链
 * 运行：node scripts/fetch-thumbs.mjs
 *
 * 输入：data/<platform>.json 里的 thumb_url 字段
 * 输出：data/thumbs/<platform>/<videoId>.jpg + JSON 里写入 thumb=/thumbs/...
 */
import fs from "node:fs/promises";
import path from "node:path";

import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const THUMBS = path.join(DATA, "thumbs");

const PLATFORMS = ["youtube", "channels", "douyin", "xhs"];

// 各平台图片 CDN 的防盗链要求
const REFERER = {
  youtube: "https://studio.youtube.com/",
  xhs: "https://creator.rednote.com/",
  douyin: "https://creator.douyin.com/",
  channels: "https://channels.weixin.qq.com/",
};

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function download(url, dest, platform) {
  const res = await fetch(url, {
    headers: {
      "user-agent": UA,
      referer: REFERER[platform] || "",
      accept: "image/avif,image/webp,image/png,image/*,*/*;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = res.headers.get("content-type") || "";
  if (!/image|octet-stream/.test(ct)) throw new Error(`not image: ${ct}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1024) throw new Error(`too small: ${buf.length}B`);
  await fs.writeFile(dest, buf);
  return buf.length;
}

let ok = 0, skip = 0, fail = 0;
const failures = [];

for (const platform of PLATFORMS) {
  const file = path.join(DATA, `${platform}.json`);
  let doc;
  try {
    doc = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    continue;
  }
  const dir = path.join(THUMBS, platform);
  await fs.mkdir(dir, { recursive: true });

  for (const v of doc.videos ?? []) {
    const rel = `/thumbs/${platform}/${v.id}.jpg`;
    const dest = path.join(dir, `${v.id}.jpg`);

    // 已有本地文件就不重复下载
    const exists = await fs.access(dest).then(() => true).catch(() => false);
    if (exists) { v.thumb = rel; skip++; continue; }
    if (!v.thumb_url) { fail++; failures.push(`${platform}/${v.id}: 无 thumb_url`); continue; }

    try {
      await download(v.thumb_url, dest, platform);
      v.thumb = rel;
      ok++;
    } catch (e) {
      fail++;
      failures.push(`${platform}/${v.id}: ${e.message}`);
    }
  }

  await fs.writeFile(file, JSON.stringify(doc, null, 1), "utf8");
}

console.log(JSON.stringify({ downloaded: ok, cached: skip, failed: fail }, null, 1));
for (const f of failures.slice(0, 8)) console.log("  ✗", f);
