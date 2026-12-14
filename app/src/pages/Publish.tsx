import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useApi } from "../lib/api";
import { Card, Stat, Loading, Empty } from "../components/ui";
import { Chart, errorBarOption } from "../components/charts";

interface PubEvent {
  id: string; platform: string; day: string; started_at: string | null; finished_at: string | null;
  title: string | null; status: "success" | "failed" | "pending"; error: string | null; url: string | null;
  attempt: number; source_file: string | null; archived_at?: string | null;
  // 服务端按「平台 + 标题前 12 字」匹配到的作品指标；匹配不上就是 undefined
  metrics?: { views: number; likes: number; shares: number; comments: number } | null;
}
interface PubData {
  days: { day: string; total: number; ok: number; bad: number; platforms: Record<string, { n: number; ok: number; bad: number; pending: number; retries: number }> }[];
  events: PubEvent[];
  totals: { attempts: number; ok: number; bad: number; retries: number; days: number };
  keepalive?: { checked_at?: string; spaces?: number | null; items?: Record<string, { state: string; at?: string; title?: string }> } | null;
  followers?: { followers: number; captured_at: string } | null;
}

// 2026-12-10 Owner 口径：只发 视频号 + 抖音 + 小红书；YouTube 彻底不发，从页面移除
const PLATFORMS: Record<string, { label: string; color: string }> = {
  channels: { label: "视频号", color: "#07c160" },
  douyin: { label: "抖音", color: "#00f2ea" },
  xhs: { label: "小红书", color: "#ff2442" },
};

// 明细表展开四列。视频号以前不占列（11-30 时它没有逐条发布台账，列里永远空着）；
// 2026-12-10 起直发日志已并入 publish_events，视频号的发布结果与播放量都能对上，恢复该列。
const COLUMNS = ["channels", "douyin", "xhs"] as const;

const STATUS_BADGE: Record<string, { t: string; cls: string }> = {
  success: { t: "成功", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  failed: { t: "失败", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
  pending: { t: "未完成", cls: "border-line text-dim-2" },
};

const mdhm = (iso: string | null) => (iso ? `${iso.slice(5, 10)} ${iso.slice(11, 16)}` : "—");

function phThumb(seed: string, ch: string) {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${h},38%,24%)"/><stop offset="100%" stop-color="hsl(${(h + 40) % 360},45%,16%)"/></linearGradient></defs><rect width="108" height="192" rx="8" fill="url(#g)"/><text x="54" y="115" font-size="44" font-family="PingFang SC,sans-serif" fill="rgba(255,255,255,.65)" text-anchor="middle">${ch}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

const thumbOf = (src: string | null) =>
  src ? `/thumbs/${src.replace(/\.(mp4|mov|m4v)$/i, "")}.jpg` : null;

interface VideoRow {
  key: string; title: string; source: string | null; thumb: string | null;
  firstDay: string; firstAt: string; archivedAt: string | null; url: string | null;
  views: number | null; viewsByPlatform: Record<string, number>;
  cells: Record<string, PubEvent | undefined>;
}

export default function Publish() {
  const [sp, setSp] = useSearchParams();
  const { data, error, loading } = useApi<PubData>("/api/publish?days=180");
  const { data: fans } = useApi<any>("/api/fans");
  const { data: pulse } = useApi<any>("/api/pulse");

  const days = useMemo(
    () => [...(data?.days ?? [])].sort((a, b) => b.day.localeCompare(a.day)),
    [data],
  );

  // 行 = 视频：按 source_file 归并（没有 source_file 的老记录用标题兜底，各自成行）
  const rows = useMemo<VideoRow[]>(() => {
    const groups = new Map<string, PubEvent[]>();
    for (const e of data?.events ?? []) {
      const key = e.source_file ? `f:${e.source_file}` : `t:${e.title ?? e.id}`;
      const arr = groups.get(key) ?? [];
      arr.push(e);
      groups.set(key, arr);
    }
    const out: VideoRow[] = [];
    for (const [key, evs] of groups) {
      const sorted = [...evs].sort((a, b) => (a.started_at || "").localeCompare(b.started_at || ""));
      const first = sorted[0];
      const cells: Record<string, PubEvent | undefined> = {};
      for (const p of COLUMNS) {
        const list = evs.filter((e) => e.platform === p);
        if (!list.length) continue;
        // 同平台若有多条（重试），成功优先，其次最新一条
        cells[p] = list.find((e) => e.status === "success")
          ?? [...list].sort((a, b) => (b.started_at || "").localeCompare(a.started_at || ""))[0];
      }
      const viewsByPlatform: Record<string, number> = {};
      for (const p of COLUMNS) {
        const e = cells[p];
        const v = e?.metrics?.views;
        if (typeof v === "number") viewsByPlatform[p] = v;
      }
      const viewsTotal = Object.values(viewsByPlatform).reduce((a, b) => a + b, 0);
      const urls = evs.filter((e) => e.status === "success" && e.url).map((e) => e.url!);
      const yt = evs.find((e) => e.platform === "youtube" && e.title)?.title;
      const longest = [...evs].filter((e) => e.title).sort((a, b) => (b.title?.length ?? 0) - (a.title?.length ?? 0))[0]?.title;
      out.push({
        key,
        title: yt || longest || "（无标题）",
        source: first.source_file,
        thumb: thumbOf(first.source_file),
        firstDay: first.day,
        firstAt: first.started_at ?? "",
        archivedAt: evs.find((e) => e.archived_at)?.archived_at ?? null,
        views: Object.keys(viewsByPlatform).length ? viewsTotal : null,
        viewsByPlatform,
        url: urls[0] ?? null,
        cells,
      });
    }
    return out;
  }, [data]);

  // 每个「首发日」有多少个视频
  const videoCountByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.firstDay, (m.get(r.firstDay) ?? 0) + 1);
    return m;
  }, [rows]);

  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  if (!days.length) {
    return (
      <div className="space-y-4">
        <Card title="发布记录">
          <Empty title="还没有发布记录">等发布流程产生日志后，这里会按天展示。</Empty>
        </Card>
      </div>
    );
  }

  const dateParam = sp.get("date") || "";
  const selected = days.some((d) => d.day === dateParam) ? dateParam : days[0].day;
  const day = days.find((d) => d.day === selected)!;

  const setDate = (d: string) => {
    const next = new URLSearchParams(sp);
    if (d) next.set("date", d); else next.delete("date");
    setSp(next);
  };

  // 该日有动作的平台记录（用于总览/失败原因）
  const events = data.events
    .filter((e) => e.day === selected)
    .sort((a, b) => (a.started_at || "").localeCompare(b.started_at || ""));

  // 明细表：只列「首次发布在该日」的视频，一个视频一行
  const dayRows = rows
    .filter((r) => r.firstDay === selected)
    .sort((a, b) => b.firstAt.localeCompare(a.firstAt));

  const retries = Object.values(day.platforms).reduce((a, p) => a + (p.retries || 0), 0);
  const platformCount = Object.keys(day.platforms).length;
  const done = day.ok + day.bad;
  const rate = done ? Math.round((day.ok / done) * 100) : 0;

  const errMap = new Map<string, number>();
  for (const e of events) {
    if (e.status !== "failed") continue;
    const key = (e.error || "未知").replace(/:.*$/, "").slice(0, 28);
    errMap.set(key, (errMap.get(key) ?? 0) + 1);
  }
  const errors = [...errMap.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  const dayIndex = days.findIndex((d) => d.day === selected);
  const prevDay = days[dayIndex + 1]?.day;
  const nextDay = days[dayIndex - 1]?.day;

  return (
    <div className="space-y-4">
      <Card
        title="按天查看"
        hint="日期是「视频首次发布」的日期；一个视频只出现一次"
        right={
          <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]">
            <button
              disabled={!prevDay}
              onClick={() => prevDay && setDate(prevDay)}
              className="px-2.5 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >上一天</button>
            <button
              disabled={!nextDay}
              onClick={() => nextDay && setDate(nextDay)}
              className="border-l border-line px-2.5 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >下一天</button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-2">
          {days.map((d) => (
            <button
              key={d.day}
              onClick={() => setDate(d.day)}
              className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
                d.day === selected ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
              }`}
            >
              {d.day.slice(5)} <span className="text-dim-2">· {videoCountByDay.get(d.day) ?? 0} 视频</span>
              {d.bad > 0 && <span className="text-rose-300"> · {d.bad} 失败</span>}
            </button>
          ))}
        </div>
      </Card>

      <Card title="发布总览" hint={`${selected} · 按平台记录统计 · 共 ${data.totals.days} 天有记录`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <Stat label="当日尝试" value={day.total} sub="含重试" />
          <Stat label="成功" value={day.ok} />
          <Stat label="失败" value={day.bad} />
          <Stat label="重试" value={retries} />
          <Stat label="成功率" value={`${rate}%`} />
          <Stat label="涉及平台" value={platformCount} />
        </div>
      </Card>

      <Card title="平台分布" hint={`${selected} · 三平台：已发 / 失败（含错误码）/ 当天无内容`}>
        <div className="grid gap-3 sm:grid-cols-3">
          {Object.entries(PLATFORMS).map(([id, p]) => {
            const c = day.platforms[id] as { n: number; ok: number; bad: number; pending: number; retries: number } | undefined;
            const errs = events.filter((e) => e.platform === id && e.status === "failed").map((e) => (e.error || "未知").replace(/:.*$/, "").slice(0, 16));
            return (
              <div key={id} className="rounded-lg border border-line/60 bg-white/[.02] px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[12px] text-dim">
                    <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                    {p.label}
                  </span>
                  {!c || c.n === 0 ? (
                    <span className="text-[10.5px] text-dim-2">当天无内容</span>
                  ) : c.bad > 0 ? (
                    <span className="text-[10.5px] text-rose-300">失败 {c.bad}</span>
                  ) : c.pending > 0 ? (
                    <span className="text-[10.5px] text-amber-300">待发 {c.pending}</span>
                  ) : (
                    <span className="text-[10.5px] text-emerald-300">已发 {c.ok}</span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-dim-2">
                  {!c || c.n === 0 ? "没排期" : `${c.ok} 成功 / ${c.bad} 失败${c.pending ? ` / ${c.pending} 待发` : ""}${c.retries ? ` · 重试 ${c.retries}` : ""}`}
                </div>
                {errs.length > 0 && (
                  <div className="mt-1 font-mono text-[10px] text-rose-300">{[...new Set(errs)].slice(0, 3).join(" · ")}</div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="平台登录态" hint={data.keepalive?.checked_at ? `最近检测 ${data.keepalive.checked_at.slice(5, 16).replace("T", " ")}` : "还没有心跳记录"}>
        <div className="grid gap-3 sm:grid-cols-3">
          {Object.entries(PLATFORMS).map(([id, p]) => {
            const k = data.keepalive?.items?.[id];
            const ok = k?.state === "ok";
            return (
              <div key={id} className="flex items-center justify-between rounded-lg border border-line/60 bg-white/[.02] px-3 py-2">
                <span className="flex items-center gap-1.5 text-[12px] text-dim">
                  <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                  {p.label}
                </span>
                <span className={`text-[11px] ${ok ? "text-emerald-300" : k ? "text-rose-300" : "text-dim-2"}`}>
                  {!k ? "无记录" : ok ? "OK" : k.state.toUpperCase()} {k?.at ? `· ${k.at.slice(11, 16)}` : ""}
                </span>
              </div>
            );
          })}
        </div>
        <div className={`mt-2 text-[11px] ${(data.keepalive?.spaces ?? 0) > 0 ? "text-rose-300" : "text-dim-2"}`}>
          残留 ego space：{data.keepalive?.spaces ?? "—"} 个
          {(data.keepalive?.spaces ?? 0) > 0 ? "（有泄漏，跑 scripts/ego_spaces.py --close 清理）" : ""}
        </div>
        <div className={`mt-2 flex flex-wrap gap-4 text-[11.5px] ${pulse?.freshness?.stale ? "text-rose-300" : "text-dim"}`}>
          <span>热榜快照 <b>{pulse?.freshness?.scanned_at ? new Date(pulse.freshness.scanned_at).toLocaleString("zh-CN", { timeZone: "Europe/Dublin" }) : "—"}</b></span>
          <span>{pulse?.freshness?.hours_old != null ? `${pulse.freshness.hours_old} 小时前` : ""}</span>
          {pulse?.freshness?.stale ? <span>⚠ 已超 48 小时，证据过期</span> : null}
        </div>
        <div className="mt-2 flex flex-wrap gap-4 text-[11.5px] text-dim">
          <span>粉丝：视频号 <b className="text-ink">{fans?.latest?.followers ?? "—"}</b></span>
          <span>小红书 <b className="text-ink">{fans?.xiaohongshu_followers ?? "—"}</b></span>
          <span>抖音 <b className="text-ink">{fans?.douyin_followers ?? "—"}</b></span>
          <span className="text-dim-2">（每日 05:20 采集）</span>
        </div>
        <div className="mt-2 text-[10.5px] text-dim-2">来源：Mac 上 <code className="font-mono">scripts/platform_keepalive.py</code> 每轮 POST 到 <code className="font-mono">/api/keepalive</code>；失效会各自发邮件。</div>
      </Card>

      <details className="rounded-xl border border-line/60 bg-white/[.02] px-4 py-3">
        <summary className="cursor-pointer text-[12px] text-dim">平台差异说明（硬性要求，供人查）</summary>
        <ul className="mt-2 space-y-1 text-[11.5px] leading-relaxed text-dim-2">
          <li>· <b>视频号</b>：竖屏 1080×1920；&gt;5MB 自动压 720p 上传；标题与简介原样；# 话题写在简介里。</li>
          <li>· <b>抖音</b>：竖屏 1080×1920；时长/文件大小上限以网页端为准（实测中）；话题用 #；封面自动取帧，可改。</li>
          <li>· <b>小红书</b>：竖屏；<b>笔记标题 ≤20 字</b>（超了要截短）；正文 ≤1000 字；话题 # 写在正文；审核对「AI生成」与医疗金融词更严。</li>
          <li>· 同一条内容三平台同标题同简介；只在平台硬限制时做必要适配（标题截断/比例），不改内容。</li>
        </ul>
      </details>

      <Card
        title={`${selected} 发布明细`}
        hint={`${dayRows.length} 个视频 · 每格显示该平台的发布结果与时间`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-[12px]">
            <thead className="text-[11px] text-dim-2">
              <tr className="border-b border-line/60">
                <th className="whitespace-nowrap py-2 pr-3">视频</th>
                <th className="whitespace-nowrap py-2 pr-3">归档时间</th>
                <th className="whitespace-nowrap py-2 pr-3">发布时间</th>
                <th className="whitespace-nowrap py-2 pr-3">播放量</th>
                {COLUMNS.map((p) => (
                  <th key={p} className="whitespace-nowrap py-2 pr-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: PLATFORMS[p].color }} />
                      {PLATFORMS[p].label}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dayRows.map((r) => {
                const ph = phThumb(r.key, (r.title || "视").slice(0, 1));
                return (
                  <tr key={r.key} className="border-b border-line/40 align-top">
                    <td className="py-2 pr-3">
                      <span className="flex items-center gap-2">
                        {r.url
                          ? <a href={r.url} target="_blank" rel="noreferrer" className="shrink-0">
                              <img src={r.thumb ?? ph} alt="" onError={(e) => { e.currentTarget.src = ph; }}
                                   className="h-[48px] w-[27px] rounded object-cover" />
                            </a>
                          : <img src={r.thumb ?? ph} alt="" onError={(e) => { e.currentTarget.src = ph; }}
                                 className="h-[48px] w-[27px] shrink-0 rounded object-cover" />}
                        <span className="min-w-0">
                          {r.url
                            ? <a className="hover:text-sky-300" href={r.url} target="_blank" rel="noreferrer">{r.title}</a>
                            : r.title}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap text-dim"
                        title={r.archivedAt ? "素材已归档到 NAS" : "还没有归档到 NAS 的记录"}>
                      {r.archivedAt
                        ? <span className="text-emerald-300/90">{mdhm(r.archivedAt)}</span>
                        : <span className="text-dim-2">待归档</span>}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap text-dim">{mdhm(r.firstAt)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums"
                        title={r.views === null ? "各平台都还没抓到这条视频的播放数据"
                          : Object.entries(r.viewsByPlatform).map(([k, v]) => `${PLATFORMS[k]?.label ?? k} ${v}`).join(" · ")}>
                      {r.views === null
                        ? <span className="text-dim-2">—</span>
                        : r.views.toLocaleString("en-US")}
                    </td>
                    {COLUMNS.map((p) => {
                      const e = r.cells[p];
                      if (!e) return <td key={p} className="py-2 pr-3 text-dim-2">—</td>;
                      const st = STATUS_BADGE[e.status] ?? STATUS_BADGE.pending;
                      return (
                        <td key={p} className="whitespace-nowrap py-2 pr-3"
                            title={[e.error, typeof e.metrics?.views === "number" ? `播放 ${e.metrics.views}` : "还没抓到该平台的播放量"]
                              .filter(Boolean).join(" · ")}>
                          {e.url
                            ? <a href={e.url} target="_blank" rel="noreferrer"><span className={`badge ${st.cls}`}>{st.t}</span></a>
                            : <span className={`badge ${st.cls}`}>{st.t}</span>}
                          <span className="mt-1 block text-[10.5px] tabular-nums">
                            {typeof e.metrics?.views === "number"
                              ? <span className="text-dim">{e.metrics.views.toLocaleString("en-US")}</span>
                              : <span className="text-dim-2">—</span>}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {!dayRows.length && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-dim-2">
                    这一天没有新的视频首发{events.length ? `（有 ${events.length} 条平台记录，但所属视频首发在别的日子）` : ""}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {errors.length > 0 && (
        <Card title="失败原因分布" hint={`${selected} · 按错误码聚合（按平台记录统计）`}>
          <Chart option={errorBarOption(errors)} height={Math.max(140, errors.length * 34 + 30)} />
        </Card>
      )}
    </div>
  );
}
