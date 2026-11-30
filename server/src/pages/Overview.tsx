import { Link } from "react-router-dom";
import { useApi, fmt, dt, cap, type Overview as O, type Platform } from "../lib/api";
import { Card, Stat, StatusBadge, Loading } from "../components/ui";
import { Chart, donutOption } from "../components/charts";

function PlatformCard({ p }: { p: Platform }) {
  const empty = !p.videos.length;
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
          <div className="mt-3 text-[25px] font-semibold tracking-tight tabular-nums">{fmt(p.totals.views)}</div>
          <div className="text-[11.5px] text-dim">
            播放 · {fmt(p.totals.videos)} 条{p.followers != null ? ` · ${fmt(p.followers)} 粉丝` : ""}
          </div>
          <div className="mt-1 text-[11px] text-dim-2">
            {[
              cap(p, "impressions") && p.totals.impressions != null ? `曝光 ${fmt(p.totals.impressions)}` : null,
              cap(p, "ctr") && p.totals.ctr != null ? `CTR ${p.totals.ctr}%` : null,
            ].filter(Boolean).join(" · ") || `${fmt(p.totals.videos)} 条视频`}
          </div>
        </>
      )}
    </Link>
  );
}

export default function Overview() {
  const { data, error, loading } = useApi<O>("/api/overview");

  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  const share = data.platforms.filter((p) => p.videos.length).map((p) => ({
    name: p.label, value: p.totals.views, color: p.color,
  }));
  const total = data.totals.views || 1;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Stat label="总播放 · 各平台合计" value={fmt(data.totals.views)} />
        <Stat label="已收录视频" value={<>{fmt(data.totals.videos)}<span className="ml-1 text-xs font-normal text-dim">条</span></>} />
        <Stat label="粉丝合计" value={fmt(data.totals.followers)} />
        <Stat label="已接入平台" value={<>{data.totals.active}<span className="ml-1 text-xs font-normal text-dim">/ {data.totals.platforms}</span></>} />
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {data.platforms.map((p) => <PlatformCard key={p.id} p={p} />)}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card title="全平台播放 Top 12" hint="点行进视频详情 · 分位＝该视频在所属平台内的播放排名百分位">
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
              {data.topVideos.map((v) => (
                <tr key={`${v.pid}-${v.id}`} className="cursor-pointer hover:bg-white/[.03]">
                  <td className="td !text-left max-w-[340px] truncate" title={v.title}>
                    {v.url
                      ? <a href={v.url} target="_blank" rel="noreferrer noopener" className="hover:text-sky-300 hover:underline">{v.title}</a>
                      : <Link to={`/v/${v.pid}/${v.id}`} className="hover:text-sky-300">{v.title}</Link>}
                  </td>
                  <td className="td !text-left"><span style={{ color: v.color }}>{v.plabel}</span></td>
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
              {!data.topVideos.length && <tr><td className="td !text-left text-dim-2" colSpan={5}>还没有数据</td></tr>}
            </tbody>
          </table>
        </Card>

        <div className="space-y-4">
          <Card title="播放量平台分布" hint="各平台占总播放的比例">
            <Chart option={donutOption(share, [fmt(data.totals.views), "总播放"])} height={220} />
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
    </div>
  );
}
