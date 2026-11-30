import { useEffect, useState } from "react";
import { useApi, fmt } from "../lib/api";
import { Card } from "../components/ui";


function phThumb(id: string, ch: string) {
  let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${h},38%,24%)"/><stop offset="100%" stop-color="hsl(${(h+40)%360},45%,16%)"/></linearGradient></defs><rect width="108" height="192" rx="8" fill="url(#g)"/><text x="54" y="115" font-size="44" font-family="PingFang SC,sans-serif" fill="rgba(255,255,255,.65)" text-anchor="middle">${ch}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

interface Row {
  id: string; title: string; published_at: string; views: number; likes: number;
  comments: number; shares: number; avg_view_s: number | null; completion_rate: number | null;
  recommends: number | null; follows: number | null; has_curve: number;
  cover: string | null; url: string | null; slug: string | null;
}
interface Data { days: number; items: Row[] }

export function Curve({ id }: { id: string }) {
  const [series, setSeries] = useState<{ t: number; retention: number }[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/retention/${id}`).then(r => r.json())
      .then(d => { if (alive) setSeries(d.series || []); }).catch(() => setSeries([]));
    return () => { alive = false; };
  }, [id]);
  if (!series) return <div className="py-3 text-[12px] text-dim-2">加载曲线…</div>;
  if (!series.length) return <div className="py-3 text-[12px] text-dim-2">这条还没有留存曲线数据</div>;
  const W = 720, H = 180, P = 28;
  const pts = series.map(p => {
    const x = P + (W - 2 * P) * (p.t / 100);
    const y = P + (H - 2 * P) * (1 - p.retention / 100);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <div className="py-2">
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} className="rounded-lg bg-black/20">
        {[0, 25, 50, 75, 100].map(v => {
          const y = P + (H - 2 * P) * (1 - v / 100);
          return (
            <g key={v}>
              <line x1={P} x2={W - P} y1={y} y2={y} stroke="#2a2f3a" strokeWidth="1" />
              <text x={4} y={y + 4} fill="#6b7280" fontSize="10">{v}%</text>
            </g>
          );
        })}
        <polyline points={pts} fill="none" stroke="#f5a742" strokeWidth="2" />
      </svg>
    </div>
  );
}

export default function ChannelStats() {
  const { data, error, loading } = useApi<Data>("/api/channel-stats?days=7&limit=60");
  const [open, setOpen] = useState<string | null>(null);
  if (loading) return null;
  if (error || !data) return <Card title="视频号数据">加载失败</Card>;
  const rows = data.items;
  return (
    <Card title={`视频号明细（近 ${data.days} 天 · ${rows.length} 条）`}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-[12px]">
          <thead className="text-[11px] text-dim-2">
            <tr className="border-b border-line/60">
              <th className="py-2 pr-3">封面</th>
              <th className="py-2 pr-3">视频</th>
              <th className="py-2 pr-3">发布</th>
              <th className="py-2 pr-3 text-right">播放</th>
              <th className="py-2 pr-3 text-right">完播率</th>
              <th className="py-2 pr-3 text-right">平均时长</th>
              <th className="py-2 pr-3 text-right">推荐</th>
              <th className="py-2 pr-3 text-right">关注</th>
              <th className="py-2 text-right">留存曲线</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <>
                <tr key={r.id} className="border-b border-line/40">
                  <td className="py-2 pr-3">
                    {(() => {
                      const src = r.cover || phThumb(r.id, (r.title || "视").slice(0, 1));
                      return r.url
                        ? <a href={r.url} target="_blank" rel="noreferrer"><img src={src} className="h-[48px] w-[27px] rounded object-cover" /></a>
                        : <img src={src} className="h-[48px] w-[27px] rounded object-cover" />;
                    })()}
                  </td>
                  <td className="max-w-[280px] truncate py-2 pr-3">
                    {r.url ? <a className="hover:text-sky-300" href={r.url} target="_blank" rel="noreferrer">{r.title}</a> : r.title}
                  </td>
                  <td className="py-2 pr-3 text-dim">{(r.published_at || "").slice(5, 16).replace("T", " ")}</td>
                  <td className="py-2 pr-3 text-right">{fmt(r.views)}</td>
                  <td className="py-2 pr-3 text-right">{r.completion_rate != null ? (r.completion_rate * 100).toFixed(1) + "%" : "—"}</td>
                  <td className="py-2 pr-3 text-right">{r.avg_view_s != null ? r.avg_view_s.toFixed(1) + "s" : "—"}</td>
                  <td className="py-2 pr-3 text-right">{r.recommends ?? "—"}</td>
                  <td className="py-2 pr-3 text-right">{r.follows ?? "—"}</td>
                  <td className="py-2 text-right">
                    {r.has_curve
                      ? <button className="text-sky-300" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "收起" : "查看"}</button>
                      : <span className="text-dim-2">—</span>}
                  </td>
                </tr>
                {open === r.id && (
                  <tr key={r.id + "-c"}><td colSpan={9}><Curve id={r.id} /></td></tr>
                )}
              </>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
