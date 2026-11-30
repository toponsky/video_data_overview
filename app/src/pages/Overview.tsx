import { Link } from "react-router-dom";
import { useApi, fmt, dt, cap, type Overview as O, type Platform } from "../lib/api";
import { Card, Stat, StatusBadge, Loading } from "../components/ui";
import { useRange } from "../lib/range";
import { Chart, donutOption } from "../components/charts";

function PlatformCard({ p, m }: { p: Platform; m?: any }) {
  const { mode } = useRange();
  const empty = !p.videos.length;
  const views = m ? m.views : p.videos.reduce((a, v) => a + v.views, 0);
  const imp = p.videos.reduce((a, v) => a + (v.impressions || 0), 0);
  const viewsFromImp = p.videos.reduce((a, v) => a + ((v.ctr || 0) / 100) * (v.impressions || 0), 0);
  const ctr = imp ? +((viewsFromImp / imp) * 100).toFixed(1) : null;
  const sumOf = (k: "likes" | "comments" | "shares" | "favorites") =>
    m ? (m[k] || 0) : p.videos.reduce((a, v) => a + (v[k] || 0), 0);
  const likeN = sumOf("likes"), favN = sumOf("favorites"), shareN = sumOf("shares");
  return (
    <Link
      to={`/p/${p.id}`}
      className="card group relative overflow-hidden p-4 transition hover:-translate-y-0.5 hover:border-[#2c3d51]"
      style={{ opacity: empty ? 0.62 : 1 }}
    >
      <span className="absolute inset-y-0 left-0 w-[2px]" style={{ background: p.color }} />
      <div className="flex items-center gap-2">
        <span className="grid h-6 w-6 place-items-center rounded-md text-[10.5px] font-bold text-[#06121c]" style={{ background: p.color }}>
          {(p.label_en || p.label).slice(0, 1).toUpperCase()}
        </span>
        <span className="text-[12.5px] font-medium">{p.label}</span>
        <span className="ml-auto"><StatusBadge status={p.status} /></span>
      </div>
      {empty ? (
        <p className="mt-3 min-h-[38px] text-[11.5px] leading-relaxed text-dim-2">{p.login ?? "采集器尚未接入。"}</p>
      ) : (
        <>
          <div className="mt-3 text-[25px] font-semibold tracking-tight tabular-nums">{fmt(views)}</div>
          <div className="text-[11.5px] text-dim">
            播放 · {fmt(m ? m.videos : p.videos.length)} 条{p.followers != null ? ` · ${fmt(p.followers)} 粉丝` : ""}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-dim-2">
            {cap(p, "likes") ? <span>赞 {fmt(likeN)}</span> : null}
            {cap(p, "favorites") ? <span>藏 {fmt(favN)}</span> : null}
            {cap(p, "shares") ? <span>转 {fmt(shareN)}</span> : null}
            {mode !== "delta" && cap(p, "impressions") && imp ? <span>曝光 {fmt(imp)}</span> : null}
            {mode !== "delta" && cap(p, "ctr") && ctr != null ? <span>CTR {ctr}%</span> : null}
          </div>
        </>
      )}
    </Link>
  );
}

export default function Overview() {
  const { data, error, loading } = useApi<O>("/api/overview");
  const { inRange, label: rangeLabel, from, to, mode } = useRange();
  const qs = new URLSearchParams({ mode });
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const { data: metrics } = useApi<any>(`/api/metrics?${qs.toString()}`);
  const { data: topDelta } = useApi<any>(`/api/top-delta?${qs.toString()}&limit=12`);

  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  // 按时间范围过滤后的视频
  const filtered = data.platforms.map((p) => ({
    ...p,
    // 平台没有发布时间时不做时间过滤，否则整块会变成 0
    videos: p.videos.some((v) => v.published_at) ? p.videos.filter((v) => inRange(v.published_at)) : p.videos,
  }));
  const filteredViews = filtered.reduce((a, p) => a + p.videos.reduce((x, v) => x + v.views, 0), 0);
  const filteredCount = filtered.reduce((a, p) => a + p.videos.length, 0);
  const topList = filtered
    .flatMap((p) => p.videos.map((v) => ({ ...v, pid: p.id, plabel: p.label, color: p.color })))
    .sort((a, b) => b.views - a.views)
    .slice(0, 12);

  const sumCap = (k: "likes" | "favorites" | "shares" | "comments") =>
    filtered.reduce((a, p) => a + (cap(p, k) ? p.videos.reduce((x, v) => x + (v[k] || 0), 0) : 0), 0);
  const totalLikes = sumCap("likes");
  const totalFavs = sumCap("favorites");
  const totalShares = sumCap("shares");

  const share = data.platforms.filter((p) => p.videos.length).map((p) => ({
    name: p.label,
    value: filtered.find((x) => x.id === p.id)?.videos.reduce((a, v) => a + v.views, 0) ?? 0,
    color: p.color,
  }));
  const total = filteredViews || 1;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Stat
          label={`播放 · ${rangeLabel}${mode === "delta" ? "（增长）" : ""}`}
          value={fmt(metrics?.totals?.views ?? filteredViews)}
          sub={`${fmt(metrics?.totals?.videos ?? filteredCount)} 条视频`}
        />
        <Stat label="点赞" value={fmt(metrics?.totals?.likes ?? totalLikes)} />
        <Stat label="收藏" value={fmt(metrics?.totals?.favorites ?? totalFavs)} />
        <Stat label="转发" value={fmt(metrics?.totals?.shares ?? totalShares)} />
      </div>

      {mode === "delta" && (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[.04] px-4 py-2.5 text-[11.5px] leading-relaxed text-amber-200/90">
          增量口径：{metrics?.coverage?.with_baseline ?? 0} / {metrics?.coverage?.videos ?? 0} 条视频已有基线快照。
          快照从 2026-11-18 开始每天积累，基线不足时增量会偏小甚至为 0。
        </div>
      )}

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {filtered.map((p) => <PlatformCard key={p.id} p={p} m={metrics?.platforms?.[p.id]} />)}
      </div>

      {mode === "delta" && (
        <Card title="增量 Top 12" hint="按这段时间内的播放增长排名；只有两个以上快照的视频才会出现">
          <div className="overflow-x-auto -mx-1 px-1">

          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">视频</th>
                <th className="th !text-left">平台</th>
                <th className="th">新增播放</th>
                <th className="th">日均</th>
                <th className="th">发布至今</th>
                <th className="th">当前总播放</th>
              </tr>
            </thead>
            <tbody>
              {(topDelta?.items ?? []).map((v: any) => (
                <tr key={`${v.platform}-${v.id}`} className="cursor-pointer hover:bg-white/[.03]">
                  <td className="td !text-left max-w-[380px] truncate" title={v.title}>
                    <Link to={`/v/${v.platform}/${v.id}`} className="hover:text-sky-300">{v.title}</Link>
                  </td>
                  <td className="td !text-left text-[11.5px] text-dim">{v.platform}</td>
                  <td className="td font-medium text-emerald-300">+{v.views}</td>
                  <td className="td text-[11.5px] text-dim">{v.per_day > 0 ? `+${v.per_day}/天` : "—"}</td>
                  <td className="td text-[11.5px] text-dim">
                    {v.age_days == null ? "—"
                      : v.age_days >= 365 ? `${(v.age_days / 365).toFixed(1)} 年`
                      : `${v.age_days} 天`}
                  </td>
                  <td className="td text-dim">{fmt(v.total)}</td>
                </tr>
              ))}
              {!(topDelta?.items ?? []).length && (
                <tr><td className="td !text-left text-dim-2" colSpan={6}>还没有两个以上快照的视频</td></tr>
              )}
            </tbody>
          </table>

          </div>
        </Card>
      )}

      {mode !== "delta" && (
      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card title="全平台播放 Top 12" hint="点行进视频详情 · 分位＝该视频在所属平台内的播放排名百分位">
          <div className="overflow-x-auto -mx-1 px-1">

          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">视频</th>
                <th className="th !text-left">平台</th>
                <th className="th">播放</th>
                <th className="th">分位</th>
                <th className="th">类型</th>
              </tr>
            </thead>
            <tbody>
              {topList.map((v) => (
                <tr key={`${v.pid}-${v.id}`} className="cursor-pointer hover:bg-white/[.03]">
                  <td className="td !text-left max-w-[340px] truncate" title={v.title}>
                    {v.url
                      ? <a href={v.url} target="_blank" rel="noreferrer noopener" className="hover:text-sky-300 hover:underline after:ml-1 after:text-[10px] after:text-dim-2 after:content-['↗'] hover:after:text-sky-300">{v.title}</a>
                      : <Link to={`/v/${v.pid}/${v.id}`} className="hover:text-sky-300">{v.title}</Link>}
                  </td>
                  <td className="td !text-left whitespace-nowrap"><span style={{ color: v.color }}>{v.plabel}</span></td>
                  <td className="td font-medium text-ink">{fmt(v.views)}</td>
                  <td className="td">
                    <span className="inline-flex items-center gap-2">
                      <span className="text-[11px] text-dim tabular-nums">{v.views_pct}</span>
                      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-[#0b1219]">
                        <span className="block h-full rounded-full bg-sky-400" style={{ width: `${v.views_pct}%` }} />
                      </span>
                    </span>
                  </td>
                  <td className="td">
                    <span className={`badge ${v.type === "short" ? "border-teal-500/40 bg-teal-500/10 text-teal-300" : "border-line text-[#8fb6d8]"}`}>
                      {v.type === "short" ? "Shorts" : "长视频"}
                    </span>
                  </td>
                </tr>
              ))}
              {!topList.length && <tr><td className="td !text-left text-dim-2" colSpan={5}>还没有数据</td></tr>}
            </tbody>
          </table>

          </div>
        </Card>

        <div className="space-y-4">
          <Card title="播放量平台分布" hint="各平台占总播放的比例">
            <Chart option={donutOption(share, [fmt(filteredViews), rangeLabel])} height={220} />
            <div className="mt-2 space-y-2">
              {share.map((s) => (
                <div key={s.name} className="flex items-center gap-2 text-[12px]">
                  <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                  <span className="text-[#cfe0f0]">{s.name}</span>
                  <span className="ml-auto text-[11px] tabular-nums text-dim-2">{((s.value / total) * 100).toFixed(1)}%</span>
                  <span className="w-16 text-right text-[11px] tabular-nums text-dim">{fmt(s.value)}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card title="口径说明">
            <p className="text-[11.5px] leading-relaxed text-dim-2">
              各平台「播放」定义不同（曝光/推荐/阅读），跨平台只比较「平台内分位」。
              页面只显示该平台真实拥有的指标，不用 0 或空值凑数。
            </p>
          </Card>
        </div>
      </div>
      )}
    </div>
  );
}
