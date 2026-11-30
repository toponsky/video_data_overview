/**
 * 把各平台的 platform.json 清单 + data 目录下的数据导入 SQLite
 * 运行：npm run import
 */
import fs from "node:fs/promises";
import path from "node:path";
import { db, setMeta } from "./db.ts";

const ROOT = process.cwd();

const TAGS: [string, RegExp][] = [
  ["亲子", /娃|孩子|宝宝|儿童|儿歌|动画|幼儿园|亲子|kids?|toddler|nursery|认车|认船|认飞机|消防|警车|工程车|火车|恐龙|绘本/i],
  ["无人机", /drone|dji|航拍|aerial|mavic|bray|dublin|ireland|spain|baleares|cala|castell|cabot|pollen|griffeen|aviva|killiney|malahide|ticknock/i],
  ["时政", /政经|中美|俄乌|台海|军事|战机|航母|伊朗|特朗普|大选|局势|评论/i],
  ["美食", /美食|探店|吃|餐|菜|food|recipe/i],
  ["科技", /(?<![A-Za-z])AI(?![A-Za-z])|人工智能|大模型|科技|芯片|显卡|电脑|编程|python|发布会/],
  ["影视", /电影|剧|短片|animation|trailer|预告/i],
  ["音乐", /歌|音乐|MV|music|song/i],
];
const tagOf = (title: string) => TAGS.find(([, re]) => re.test(title))?.[0] ?? "其他";

const upsertPlatform = db.prepare(`
  INSERT INTO platforms (id,label,label_en,color,home,status,account,period,followers,capabilities,notes,login,has_collector,updated_at,sort_order)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET
    label=excluded.label, label_en=excluded.label_en, color=excluded.color, home=excluded.home,
    status=excluded.status, account=excluded.account, period=excluded.period, followers=excluded.followers,
    capabilities=excluded.capabilities, notes=excluded.notes, login=excluded.login,
    has_collector=excluded.has_collector, updated_at=excluded.updated_at, sort_order=excluded.sort_order
`);

const upsertVideo = db.prepare(`
  INSERT INTO videos (platform_id,id,title,published_at,duration_s,type,tag,views,impressions,ctr,avg_view_s,likes,comments,shares,favorites,url,thumb)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(platform_id,id) DO UPDATE SET
    title=excluded.title, published_at=excluded.published_at, duration_s=excluded.duration_s,
    type=excluded.type, tag=excluded.tag, views=excluded.views, impressions=excluded.impressions,
    ctr=excluded.ctr, avg_view_s=excluded.avg_view_s, likes=excluded.likes, comments=excluded.comments,
    shares=excluded.shares, favorites=excluded.favorites, thumb=excluded.thumb, url=excluded.url
`);

const upsertVideoMetrics = db.prepare(`
  INSERT INTO video_metrics (platform_id, video_id, captured_on, views, likes, comments, shares, favorites, impressions, ctr, avg_view_s, updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(platform_id, video_id, captured_on) DO UPDATE SET
    views=excluded.views, likes=excluded.likes, comments=excluded.comments,
    shares=excluded.shares, favorites=excluded.favorites, impressions=excluded.impressions,
    ctr=excluded.ctr, avg_view_s=excluded.avg_view_s, updated_at=excluded.updated_at
`);

const insertSnapshot = db.prepare(`
  INSERT INTO snapshots (platform_id, captured_at, views, videos, followers)
  VALUES (?,?,?,?,?)
  ON CONFLICT(platform_id, captured_at) DO UPDATE SET views=excluded.views, videos=excluded.videos, followers=excluded.followers
`);

// 采集流水：一次采集一个平台一行。RUN_AT 由采集方传入（Pi 重新导入时复用同一个值），
// 这样同一轮数据在两台机器上时间戳一致，重跑导入也不会产生重复行。
const insertRun = db.prepare(`
  INSERT INTO collect_runs (platform_id, run_at, data_updated_at, videos, views, impressions, followers, source_file, source_mtime, note)
  VALUES (?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(platform_id, run_at) DO UPDATE SET
    data_updated_at=excluded.data_updated_at, videos=excluded.videos, views=excluded.views,
    impressions=excluded.impressions, followers=excluded.followers,
    source_file=excluded.source_file, source_mtime=excluded.source_mtime, note=excluded.note
`);

// 采集范围（由 collect.sh 传入）：默认不限制；只导入本轮真的采过的平台，
// 避免把旧数据当成当天快照重新写一遍
const only = (process.env.VIDEOSTATS_PLATFORMS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const dirs = (await fs.readdir(path.join(ROOT, "platforms"), { withFileTypes: true }))
  .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
  .map((d) => d.name)
  .filter((id) => only.length === 0 || only.includes("all") || only.includes(id))
  .sort();

const report: string[] = [];
const today = new Date().toISOString().slice(0, 10);
// 一次 import = 一次采集，所有平台共用同一个 run_at，方便按次汇总
const runAt = process.env.RUN_AT || new Date().toISOString();

for (const id of dirs) {
  let manifest: any;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(ROOT, "platforms", id, "platform.json"), "utf8"));
  } catch {
    report.push(`${id}: 跳过（没有 platform.json）`);
    continue;
  }

  const hasCollector = await fs.access(path.join(ROOT, "platforms", id, "collector.js")).then(() => 1).catch(() => 0);
  const dataFile = path.join(ROOT, "data", `${id}.json`);
  let dataMtime: string | null = null;
  try { dataMtime = (await fs.stat(dataFile)).mtime.toISOString(); } catch { /* 无文件 */ }
  let data: any = null;
  try {
    data = JSON.parse(await fs.readFile(dataFile, "utf8"));
  } catch { /* 尚未采集 */ }

  const status = data ? manifest.status : (manifest.status === "active" ? "pending" : manifest.status);

  upsertPlatform.run(
    manifest.id, manifest.label, manifest.label_en ?? manifest.label, manifest.color, manifest.home ?? null,
    status, data?.account ?? null, data?.period ?? manifest.period ?? null, data?.followers ?? null,
    JSON.stringify(manifest.capabilities ?? {}), manifest.notes ?? null, manifest.login ?? null,
    hasCollector, data?.updated_at ?? null, manifest.order ?? 99,
  );

  // 空数据不覆盖旧数据（采集失败的兜底）
  if (data && (!data.videos || data.videos.length === 0)) {
    insertRun.run(manifest.id, runAt, data.updated_at ?? null, 0, null, null, data.followers ?? null,
      path.relative(ROOT, dataFile), dataMtime, "空数据，保留库中旧值");
    report.push(`${manifest.id}: 数据为空，保留库中旧数据`);
    continue;
  }
  // 每次导入都重建该平台视频，避免残留已删除的视频
  db.prepare("DELETE FROM videos WHERE platform_id=?").run(manifest.id);

  const videos = (data?.videos ?? []).filter((v: any) => v && v.title && typeof v.views === "number");
  for (const [i, v] of videos.entries()) {
    upsertVideo.run(
      manifest.id, String(v.id ?? `${manifest.id}-${i + 1}`), String(v.title),
      v.published_at ?? null, Number(v.duration_s) || 0,
      v.type ?? ((Number(v.duration_s) || 0) <= 60 ? "short" : "video"),
      v.tag ?? tagOf(String(v.title)),
      Number(v.views) || 0, v.impressions ?? null, v.ctr ?? null, v.avg_view_s ?? null,
      v.likes ?? null, v.comments ?? null, v.shares ?? null, v.favorites ?? null,
      v.url ?? null, v.thumb ?? null,
    );
    upsertVideoMetrics.run(
      manifest.id, String(v.id ?? `${manifest.id}-${i + 1}`), today,
      Number(v.views) || 0, v.likes ?? null, v.comments ?? null, v.shares ?? null,
      v.favorites ?? null, v.impressions ?? null, v.ctr ?? null, v.avg_view_s ?? null,
      new Date().toISOString(),
    );
  }

  if (data) {
    const totals = data.totals ?? {};
    const views = videos.reduce((a: number, v: any) => a + (Number(v.views) || 0), 0);
    const capturedAt = String(data.updated_at ?? new Date().toISOString()).slice(0, 13); // 按小时去重
    insertSnapshot.run(manifest.id, capturedAt, totals.views ?? views, videos.length, data.followers ?? null);

    // 数据文件的写入时间比本次导入早太多 → 本次采集可能没更新它，流水里标一下
    const staleMin = dataMtime ? (Date.now() - Date.parse(dataMtime)) / 60000 : null;
    const note = staleMin != null && staleMin > 30
      ? `数据文件 ${Math.round(staleMin)} 分钟未更新，疑似本次采集未写入`
      : null;
    insertRun.run(manifest.id, runAt, data.updated_at ?? null, videos.length, totals.views ?? views,
      totals.impressions ?? null, data.followers ?? null, path.relative(ROOT, dataFile), dataMtime, note);
  }

  report.push(`${manifest.id}: ${videos.length} 条视频 ${data ? "" : "(无数据)"}`);
}

setMeta("last_import", new Date().toISOString());
setMeta("last_run_at", runAt);
console.log("导入完成");
for (const line of report) console.log("  " + line);
