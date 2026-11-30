import { Link, useParams } from "react-router-dom";
import { useApi, fmt, dur, cap, type VideoDetail, type Platform } from "../lib/api";
import { Card, Stat, Loading, Empty } from "../components/ui";
import { Chart, gaugeOption, trendOption } from "../components/charts";

export default function VideoPage() {
  const { pid = "", vid = "" } = useParams();
  const { data, error, loading } = useApi<VideoDetail>(`/api/videos/${pid}/${vid}`);
  const { data: platform } = useApi<Platform>(`/api/platforms/${pid}`);

  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  const v = data.video;
  const p = platform;
  const mult = data.median.views ? (v.views / data.median.views).toFixed(2) : "—";

  return (
    <div className="space-y-4">
      <div className="text-[11.5px] text-dim-2">
        <Link to="/" className="hover:text-sky-300">总览</Link> / <Link to={`/p/${pid}`} className="hover:text-sky-300">{p?.label ?? pid}</Link> / 视频详情
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold leading-snug">{v.title}</h1>
          {v.url && (
            <a href={v.url} target="_blank" rel="noreferrer noopener"
               className="rounded-lg border border-line bg-panel px-2.5 py-1 text-[11.5px] text-sky-300 hover:border-sky-500/40">
              打开视频 ↗
            </a>
          )}
        </div>
        <p className="mt-1 text-[11.5px] text-dim-2">
          {p?.label} · {v.type === "short" ? "Shorts" : "长视频"} · 时长 {dur(v.duration_s)} · <span className="chip">{v.tag}</span>
        </p>
        {v.id && !v.id.startsWith("wx-") && (
          <div className="mt-2 flex items-center gap-2 text-[11px] text-dim-2">
            <span>平台视频 ID</span>
            <code className="max-w-[420px] truncate rounded border border-line bg-[#0a1219] px-1.5 py-0.5 text-[10.5px] text-dim">{v.id}</code>
            <button
              onClick={() => navigator.clipboard?.writeText(v.id)}
              className="rounded border border-line px-2 py-0.5 text-[10.5px] hover:border-sky-500/40 hover:text-sky-300"
            >复制</button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
        <Stat label="播放" value={fmt(v.views)} />
        {cap(p, "impressions") && <Stat label="曝光" value={fmt(v.impressions)} />}
        {cap(p, "ctr") && <Stat label="点击率" value={<>{v.ctr ?? "—"}<span className="text-xs font-normal text-dim">%</span></>} />}
        {cap(p, "avg_view_duration") && <Stat label="平均观看" value={dur(v.avg_view_s)} />}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card title="跟同平台其他视频比" hint={`基准：该平台其余 ${data.peers} 条视频的中位数`}>
          <div className="overflow-x-auto -mx-1 px-1">

          <table className="w-full">
            <tbody>
              <tr>
                <td className="td !text-left text-dim">播放</td>
                <td className="td font-semibold text-ink">{fmt(v.views)}</td>
                <td className="td !text-left text-[11.5px] text-dim-2">
                  中位 {fmt(data.median.views)} →{" "}
                  <span className={v.views >= data.median.views ? "text-emerald-300" : "text-rose-300"}>{mult}×</span>
                </td>
              </tr>
              {cap(p, "impressions") && (
                <tr>
                  <td className="td !text-left text-dim">曝光</td>
                  <td className="td">{fmt(v.impressions)}</td>
                  <td className="td !text-left text-[11.5px] text-dim-2">中位 {fmt(data.median.impressions)}</td>
                </tr>
              )}
              {cap(p, "ctr") && (
                <tr>
                  <td className="td !text-left text-dim">点击率</td>
                  <td className="td">{v.ctr != null ? `${v.ctr}%` : "—"}</td>
                  <td className="td !text-left text-[11.5px] text-dim-2">中位 {data.median.ctr.toFixed(1)}%</td>
                </tr>
              )}
              <tr>
                <td className="td !text-left text-dim">同标签</td>
                <td className="td">{data.sameTag.length + 1} 条</td>
                <td className="td !text-left text-[11.5px] text-dim-2">「{v.tag}」类内容</td>
              </tr>
            </tbody>
          </table>

          </div>
        </Card>

        <Card title="平台内位置" hint={`播放量在 ${p?.label ?? ""} 全部 ${p?.videos.length ?? 0} 条里排第 ${data.rank} 名`}>
          <Chart option={gaugeOption(v.views_pct)} height={190} />
          <p className="text-center text-[11.5px] text-dim-2">
            排第 <span className="text-ink">{data.rank}</span> 名 / 共 {p?.videos.length ?? 0} 条 · 超过 <span className="text-ink">{v.views_pct}%</span> 的同平台视频
          </p>
        </Card>
      </div>

      <Card
        title="指标趋势"
        hint={data.history.length > 1
          ? `每天一条快照 · 共 ${data.history.length} 天 · 最近 ${data.history[data.history.length - 1].captured_on} ${data.history[data.history.length - 1].updated_at ? new Date(data.history[data.history.length - 1].updated_at!).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : ""}`
          : `每天采集一次 · 当前快照 ${data.history[0]?.captured_on ?? "—"}${data.history[0]?.updated_at ? " " + new Date(data.history[0].updated_at!).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : ""}`}
      >
        {data.history.length > 1 ? (
          <Chart
            option={trendOption(data.history.map((h) => ({
              d: h.captured_on,
              views: h.views ?? 0,
              likes: h.likes ?? 0,
              favorites: h.favorites ?? 0,
              shares: h.shares ?? 0,
            })))}
            height={220}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-line/80 px-4 py-8 text-center text-[12px] text-dim-2">
            第一个快照：{data.history[0]?.captured_on ?? "—"} · 播放 {fmt(data.history[0]?.views ?? v.views)}
            <br />明天的采集会生成第二个点，趋势图从这里开始
          </div>
        )}
        {data.delta && (
          <div className="mt-3 flex flex-wrap gap-2 text-[11.5px]">
            {([
              ["播放", data.delta.views], ["点赞", data.delta.likes], ["评论", data.delta.comments],
              ["收藏", data.delta.favorites], ["转发", data.delta.shares],
            ] as [string, number][]).map(([k, n]) => (
              <span key={k} className={`rounded-md border px-2 py-1 ${n > 0 ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-300" : n < 0 ? "border-rose-500/30 text-rose-300" : "border-line text-dim-2"}`}>
                {k} {n > 0 ? "+" : ""}{n}
                {data.delta!.days > 1 ? ` / ${data.delta!.days}天` : ""}
              </span>
            ))}
          </div>
        )}
      </Card>

      <Card title="同标签的其他视频">
        {data.sameTag.length ? (
          <div className="overflow-x-auto -mx-1 px-1">

          <table className="w-full">
            <thead>
              <tr><th className="th !text-left">视频</th><th className="th">播放</th><th className="th">分位</th></tr>
            </thead>
            <tbody>
              {data.sameTag.map((x) => (
                <tr key={x.id} className="cursor-pointer hover:bg-white/[.03]">
                  <td className="td !text-left max-w-[420px] truncate">
                    <Link to={`/v/${pid}/${x.id}`} className="hover:text-sky-300">{x.title}</Link>
                  </td>
                  <td className="td">{fmt(x.views)}</td>
                  <td className="td">{x.views_pct}</td>
                </tr>
              ))}
            </tbody>
          </table>

          </div>
        ) : <Empty title="这一类只有这一条">换一类内容，或者多发同类视频再来对比。</Empty>}
      </Card>
    </div>
  );
}
