import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApi, fmt, dur, dt, cap, type Platform, type Video } from "../lib/api";
import { Card, Stat, StatusBadge, Segmented, Empty, Loading, Bar } from "../components/ui";
import { useRange } from "../lib/range";
import { Chart, barOption, donutOption, publishOption } from "../components/charts";

type SortKey = keyof Pick<Video, "views" | "views_pct" | "ctr" | "avg_view_s" | "duration_s" | "likes" | "comments">;
type Filter = "all" | "short" | "video";

export default function PlatformPage() {
  const { id = "" } = useParams();
  const { data, error, loading } = useApi<Platform>(`/api/platforms/${id}`);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "views", dir: -1 });
  const [filter, setFilter] = useState<Filter>("all");
  const { inRange, label: rangeLabel, from: rangeFrom, to: rangeTo, mode } = useRange();
  const mqs = new URLSearchParams({ mode });
  if (rangeFrom) mqs.set("from", rangeFrom);
  if (rangeTo) mqs.set("to", rangeTo);
  const { data: agg } = useApi<any>(`/api/metrics?${mqs.toString()}`);
  const [q, setQ] = useState("");


  const videos = useMemo(() => {
    if (!data) return [];
    return data.videos
      .filter((v) => filter === "all" || v.type === filter)
      .filter((v) => inRange(v.published_at))
      .filter((v) => !q || v.title.toLowerCase().includes(q.toLowerCase()))
      .slice()
      .sort((a, b) => ((a[sort.key] ?? -1) > (b[sort.key] ?? -1) ? 1 : (a[sort.key] ?? -1) < (b[sort.key] ?? -1) ? -1 : 0) * sort.dir);
  }, [data, filter, q, sort, inRange]);

  // 近 90 天每天的发布条数（用于发布节奏图）
  const publishDays = useMemo(() => {
    const map = new Map<string, number>();
    const end = new Date(rangeTo || new Date().toISOString().slice(0, 10));
    const start = rangeFrom
      ? new Date(rangeFrom)
      : new Date(end.getTime() - 89 * 864e5);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      map.set(new Date(d).toISOString().slice(0, 10), 0);
    }
    for (const v of data?.videos ?? []) {
      if (!v.published_at) continue;
      const day = new Date(v.published_at).toISOString().slice(0, 10);
      if (map.has(day)) map.set(day, (map.get(day) ?? 0) + 1);
    }
    return [...map].map(([day, n]) => ({ day, n }));
  }, [data]);

  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  if (!data.videos.length) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">{data.label}</h1>
          <StatusBadge status={data.status} />
        </div>
        <Card>
          <Empty title="采集器尚未接入">
            {data.login}<br /><br />
            {data.notes}<br /><br />
            采集器文件：<code className="rounded border border-line bg-[#0a1219] px-1">platforms/{id}/collector.js</code>
            {data.has_collector ? "（已存在）" : "（尚未创建）"}，跑完后执行 <code className="rounded border border-line bg-[#0a1219] px-1">npm run import</code> 即可。
          </Empty>
        </Card>
      </div>
    );
  }

  // 全部汇总都按时间范围重算（不只是播放）
  const inRangeVideos = data.videos.filter((v) => inRange(v.published_at));
  const sumOf = (k: "views" | "likes" | "comments" | "shares" | "favorites" | "impressions") =>
    inRangeVideos.reduce((a, v) => a + ((v[k] as number) || 0), 0);
  const impSum = sumOf("impressions");
  const viewsFromImp = inRangeVideos.reduce((a, v) => a + ((v.ctr || 0) / 100) * (v.impressions || 0), 0);
  const mm = agg?.platforms?.[pid];
  const t = {
    views: mode === "delta" && mm ? mm.views : sumOf("views"),
    likes: mode === "delta" && mm ? mm.likes : sumOf("likes"),
    comments: mode === "delta" && mm ? mm.comments : sumOf("comments"),
    shares: mode === "delta" && mm ? mm.shares : sumOf("shares"),
    favorites: mode === "delta" && mm ? mm.favorites : sumOf("favorites"),
    impressions: impSum,
    ctr: impSum ? +((viewsFromImp / impSum) * 100).toFixed(1) : null,
    videos: inRangeVideos.length,
  };
  const maxInRange = Math.max(...inRangeVideos.map((v) => v.views), 1);
  const topInRange = [...inRangeVideos].sort((a, b) => b.views - a.views)[0];
  const top = [...inRangeVideos].sort((a, b) => b.views - a.views).slice(0, 10).map((v) => ({ name: v.title, value: v.views }));
  const maxViews = Math.max(...data.videos.map((v) => v.views), 1);
  const th = (key: SortKey, label: string, cls = "") => (
    <th className={`th ${cls} ${sort.key === key ? "!text-sky-300" : ""}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === -1 ? 1 : -1) : -1 }))}>
      {label}{sort.key === key ? (sort.dir === -1 ? " ↓" : " ↑") : ""}
    </th>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-semibold">{data.label}
            <span className="text-[12px] font-normal text-dim">{data.account}</span>
          </h1>
          <p className="mt-0.5 text-[11.5px] text-dim-2">
            口径：{data.period === "lifetime" ? "全时段" : data.period} · 最近采集 {dt(data.updated_at)}
          </p>
        </div>
        <div className="ml-auto"><StatusBadge status={data.status} /></div>
      </div>

      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        <Stat label="播放" value={fmt(t.views)} sub={rangeLabel} />
        {cap(data, "likes") && <Stat label="点赞" value={fmt(t.likes)} />}
        {cap(data, "favorites") && <Stat label="收藏" value={fmt(t.favorites)} />}
        {cap(data, "shares") && <Stat label="转发" value={fmt(t.shares)} />}
        {cap(data, "comments") && <Stat label="评论" value={fmt(t.comments)} />}
        {cap(data, "impressions") && <Stat label="曝光" value={fmt(t.impressions)} />}
        {cap(data, "ctr") && <Stat label="点击率" value={<>{t.ctr ?? "—"}<span className="text-xs font-normal text-dim">%</span></>} />}
        <Stat label="视频数" value={fmt(t.videos)} />
        {t.views > 0 && topInRange && (
          <Stat label="第一名占比" value={<>{((topInRange.views / t.views) * 100).toFixed(1)}<span className="text-xs font-normal text-dim">%</span></>} />
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="播放量 Top 10" hint="柱长＝播放量，右侧为数值">
          <Chart option={barOption(top, data.color)} height={310} />
        </Card>
        <Card title="播放集中度" hint="第一名与其余视频的占比">
          <Chart
            option={donutOption(
              [
                { name: topInRange?.title ?? "", value: topInRange?.views ?? 0, color: data.color },
                { name: "其余视频", value: Math.max(t.views - (topInRange?.views ?? 0), 0), color: "#33414f" },
              ],
              [`${t.views ? (((topInRange?.views ?? 0) / t.views) * 100).toFixed(1) : "0"}%`, "第一名占比"],
            )}
            height={250}
          />
        </Card>
      </div>

      <Card title="发布节奏" hint={`按发布时间统计 · 当前范围：${rangeLabel}（右上角可切换）`}>
        <Chart option={publishOption(publishDays)} height={150} />
      </Card>

      <Card
        title="视频列表"
        hint={`点表头排序 · 分位＝该视频在 ${data.label} 全部内容里的播放排名百分位`}
        right={
          <div className="flex items-center gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索标题…"
              className="w-44 rounded-lg border border-line bg-[#0a1119] px-3 py-1.5 text-[12px] outline-none focus:border-[#2f5570]"
            />
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: `全部 ${inRangeVideos.length}` },
                { value: "short", label: `Shorts ${inRangeVideos.filter((v) => v.type === "short").length}` },
                { value: "video", label: `长视频 ${inRangeVideos.filter((v) => v.type === "video").length}` },
              ]}
            />
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">视频</th>
                <th className="th !text-left">打开</th>
                {th("duration_s", "时长")}
                {th("views", "播放")}
                {th("views_pct", "分位")}
                {cap(data, "ctr") && th("ctr", "点击率")}
                {cap(data, "avg_view_duration") && th("avg_view_s", "平均观看")}
                {cap(data, "likes") && th("likes", "赞")}
                {cap(data, "comments") && th("comments", "评论")}
                <th className="th !text-left">标签</th>
              </tr>
            </thead>
            <tbody>
              {videos.map((v) => (
                <tr key={v.id} className="cursor-pointer hover:bg-white/[.03]">
                  <td className="td !text-left max-w-[360px] truncate" title={v.title}>
                    {v.url
                      ? <a href={v.url} target="_blank" rel="noreferrer noopener" className="hover:text-sky-300 hover:underline after:ml-1 after:text-[10px] after:text-dim-2 after:content-['↗'] hover:after:text-sky-300">{v.title}</a>
                      : <Link to={`/v/${data.id}/${v.id}`} className="hover:text-sky-300">{v.title}</Link>}
                  </td>
                  <td className="td !text-left">
                    {v.url
                      ? <Link to={`/v/${data.id}/${v.id}`} className="text-[11px] text-dim-2 hover:text-sky-300">详情</Link>
                      : <span className="text-[11px] text-dim-2">—</span>}
                  </td>
                  <td className="td">{dur(v.duration_s)}</td>
                  <td className="td font-medium text-ink">{fmt(v.views)}</td>
                  <td className="td"><Bar value={v.views_pct} max={100} color={data.color} /></td>
                  {cap(data, "ctr") && <td className="td">{v.ctr != null ? `${v.ctr}%` : "—"}</td>}
                  {cap(data, "avg_view_duration") && <td className="td">{dur(v.avg_view_s)}</td>}
                  {cap(data, "likes") && <td className="td">{fmt(v.likes)}</td>}
                  {cap(data, "comments") && <td className="td">{fmt(v.comments)}</td>}
                  <td className="td !text-left"><span className="chip">{v.tag}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!videos.length && <div className="py-10 text-center text-[12px] text-dim-2">没有匹配的视频</div>}
        </div>
      </Card>
    </div>
  );
}
