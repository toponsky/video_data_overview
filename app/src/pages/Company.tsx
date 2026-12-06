import { useMemo, useState } from "react";
import { useApi } from "../lib/api";
import { Card, Stat, Loading } from "../components/ui";
import { Curve } from "../components/ChannelStats";


function phThumb(id: string, ch: string) {
  let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="hsl(${h},38%,24%)"/><stop offset="100%" stop-color="hsl(${(h+40)%360},45%,16%)"/></linearGradient></defs><rect width="108" height="192" rx="8" fill="url(#g)"/><text x="54" y="115" font-size="44" font-family="PingFang SC,sans-serif" fill="rgba(255,255,255,.65)" text-anchor="middle">${ch}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

interface CompanyItem {
  id: number; day: string; slug: string; type: string; title: string;
  platforms: string | null; status: string; published_at: string | null;
  views: number; likes: number; shares: number; comments: number;
  video_path: string | null; note: string | null; cost: number;
  video_id: string | null; completion_rate: number | null; avg_view_s: number | null;
  recommends: number | null; follows: number | null;
  publish_method: string | null; variant: string | null; versions_json: string | null; selection_json: string | null;
  cover: string | null; url: string | null;
  created_at: string; updated_at: string;
}
interface CompanyData {
  days: { day: string; n: number; views: number; likes: number; shares: number; cost: number }[];
  items: CompanyItem[];
  totals: { n: number; views: number; likes: number; shares: number; cost: number };
}

const TYPE_LABEL: Record<string, { t: string; c: string }> = {
  comedy: { t: "搞笑", c: "#f59e0b" },
  news: { t: "热点解读", c: "#ef4444" },
  music: { t: "流行歌曲", c: "#a855f7" },
  drama: { t: "剧情", c: "#f97316" },
};
const PLATFORM_LABEL: Record<string, string> = {
  douyin: "抖音", xhs: "小红书", channels: "视频号", sph: "视频号", youtube: "YouTube",
};
const STATUS: Record<string, { t: string; cls: string }> = {
  draft: { t: "草稿", cls: "border-line text-dim-2" },
  ready: { t: "待发布", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  published: { t: "已发布", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  failed: { t: "失败", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
};

const hhmm = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "—";

// 制作耗时：秒 → 45 分 / 1 小时 31 分
const fmtSpan = (s: number | null | undefined) => {
  if (s == null || s <= 0) return "—";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
};

export default function CompanyPage() {
  const { data, error, loading } = useApi<CompanyData>("/api/company");
  const { data: rev } = useApi<{ items: any[] }>("/api/daily-reviews?days=60");
  const { data: fansData } = useApi<{ latest: any; history: any[]; sources: any[] }>("/api/fans");
  const { data: balData } = useApi<{ checked_at: string | null; items: any[] }>("/api/balances");
  const [day, setDay] = useState<string | null>(null);
  const [curve, setCurve] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<any | null>(null);

  const days = data?.days ?? [];
  const activeDay = day ?? days[0]?.day ?? null;
  const { data: costData } = useApi<{ items: any[] }>(
    `/api/cost${activeDay ? `?from=${activeDay}&to=${activeDay}` : ""}`
  );
  const { data: costAll } = useApi<{ items: any[] }>("/api/cost");
  const { data: gpuData } = useApi<{ days: any[]; last: any }>("/api/gpu/daily?days=30");
  const [gpuRange, setGpuRange] = useState(7);
  const { data: gpuHourly } = useApi<{
    days: number; samples: number; hour_totals: number[];
    rows: { b: number; hours: number[] }[];
  }>(`/api/gpu/hourly?days=${gpuRange}`);
  const items = useMemo(
    () => (data?.items ?? [])
      .filter((i) => (activeDay ? i.day === activeDay : true))
      .slice()
      .sort((a, b) => {
        const pa = a.status === "published" ? 0 : 1;
        const pb = b.status === "published" ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return String(b.published_at || "").localeCompare(String(a.published_at || ""));
      }),
    [data, activeDay],
  );
  const reviews = rev?.items ?? [];
  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  const sum = items.reduce((a, i) => ({
    views: a.views + (i.views || 0), likes: a.likes + (i.likes || 0),
    shares: a.shares + (i.shares || 0), cost: a.cost + (i.cost || 0),
  }), { views: 0, likes: 0, shares: 0, cost: 0 });
  const published = items.filter((i) => i.status === "published").length;

  return (
    <div className="space-y-4">
      <Card
        title="按天查看"
        right={activeDay ? (
          <a
            href={`/videos/stories/${activeDay}/`}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-line px-2.5 py-1.5 text-[11px] text-dim transition hover:text-ink"
            title="当天全部生产物：剧本 / 分镜 / 提示词 / 静帧 / 逐镜片段 / 成片"
          >📁 {activeDay} 成片页</a>
        ) : null}
      >
        <div className="flex flex-wrap gap-2">
          {days.map((d) => (
            <button
              key={d.day}
              onClick={() => setDay(d.day)}
              className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
                d.day === activeDay ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
              }`}
            >
              {d.day.slice(5)} <span className="text-dim-2">· {d.n} 条</span>
            </button>
          ))}
          {!days.length && <span className="text-[12px] text-dim-2">还没有发布记录</span>}
        </div>
      </Card>

      <Card title="平台余额" extra={balData?.checked_at ? `检查于 ${String(balData.checked_at).slice(5, 16).replace("T", " ")}` : undefined}>
        {(() => {
          const LABEL: Record<string, string> = {
            rnote: "Rnote", deepseek: "DeepSeek", volc: "火山方舟", runninghub: "RunningHub", runninghub_cn: "RunningHub CN", tikhub: "TikHub",
          };
          const SYM: Record<string, string> = { USD: "$", CNY: "¥", EUR: "€" };
          const ST: Record<string, { t: string; c: string }> = {
            ok: { t: "正常", c: "text-emerald-300" },
            no_credit: { t: "欠费", c: "text-rose-300" },
            bad_key: { t: "key 失效", c: "text-rose-300" },
            no_key: { t: "无 key", c: "text-amber-300" },
            error: { t: "检查失败", c: "text-amber-300" },
          };
          const items = balData?.items ?? [];
          if (!items.length) return <div className="text-[12px] text-dim-2">还没有余额快照（看门狗每天 09:05 推一次）</div>;
          return (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {items.map((b: any) => {
                const st = ST[b.state] || { t: b.state || "—", c: "text-dim-2" };
                const sym = SYM[b.currency] || "";
                const hasNum = b.balance != null;
                return (
                  <div key={b.service} className="rounded-lg border border-line/60 bg-white/[0.02] px-3 py-2">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[11px] text-dim-2">{LABEL[b.service] || b.service}</span>
                      <span className={`text-[10px] ${st.c}`}>{st.t}</span>
                    </div>
                    <div className="mt-1 text-lg font-semibold tabular-nums">
                      {hasNum ? `${sym}${Number(b.balance).toFixed(2)}` : "—"}
                    </div>
                    <div className="text-[10px] text-dim-2">
                      {b.spend_today == null ? "今日消耗待首次快照"
                        : b.topup ? "今日有充值，消耗未计"
                        : b.spend_today > 0 ? `今日 −${sym}${Number(b.spend_today).toFixed(2)}`
                        : "今日无消耗"}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
      </Card>

      {fansData?.latest && (
        <Card title="粉丝进度（目标 1000）">
          <div className="flex items-end gap-4">
            <div>
              <div className="text-3xl font-semibold">{fansData.latest.followers}</div>
              <div className="text-[11px] text-dim-2">当前粉丝（{String(fansData.latest.captured_at).slice(0, 10)}）</div>
            </div>
            <div className="flex-1">
              <div className="mb-1 h-2 w-full overflow-hidden rounded bg-white/10">
                <div className="h-full rounded bg-emerald-400" style={{ width: `${Math.min(100, (fansData.latest.followers / 1000) * 100)}%` }} />
              </div>
              <div className="text-[11px] text-dim-2">还差 {Math.max(0, 1000 - fansData.latest.followers)} 个</div>
            </div>
          </div>
          {fansData.sources?.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-dim">
              {fansData.sources.map((s: any) => (
                <span key={s.source} className="rounded bg-white/5 px-2 py-1">{s.source} {s.total}</span>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card title="成本明细">
        {(() => {
          const labels: Record<string, string> = {
            power: "电费", llm: "LLM（DeepSeek）",
            volc: "火山 Seedance", tikhub: "TikHub（采集）", collect: "TikHub（采集）",
            rnote: "Rnote API（小红书）", deepseek: "DeepSeek（实测）", runninghub: "RunningHub（实测）", runninghub_cn: "RunningHub CN（实测）",
            storage: "存储", other: "其他", daily: "其他",
          };
          const agg = (rows: any[]) => {
            const by: Record<string, number> = {};
            for (const r of rows) {
              if (r.category === "network") continue; // 网费已停记（2026-12-01）
              const k = labels[r.category] || r.category || "其他";
              by[k] = (by[k] || 0) + (Number(r.amount_cny) || 0);
            }
            return by;
          };
          const day = agg(costData?.items ?? []);
          const all = agg(costAll?.items ?? []);
          const keys = Array.from(new Set([...Object.keys(all), ...Object.keys(day)]))
            .sort((a, b) => (all[b] || 0) - (all[a] || 0));
          const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
          return (
            <div className="text-[12px]">
              <div className="mb-2 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <span><span className="text-dim-2">当日</span> <span className="text-lg font-semibold text-amber-300">{sum(day).toFixed(2)} 元</span></span>
                <span><span className="text-dim-2">累计</span> <span className="text-lg font-semibold">{sum(all).toFixed(2)} 元</span></span>
              </div>
              {keys.length === 0 && <div className="text-dim-2">还没有成本记录</div>}
              <table className="w-full max-w-[520px]">
                <thead className="text-[11px] text-dim-2">
                  <tr><th className="text-left font-normal">类目</th><th className="text-right font-normal">当日</th><th className="text-right font-normal">累计</th></tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k} className="border-b border-line/30">
                      <td className="py-1 text-dim">{k}</td>
                      <td className="py-1 text-right">{day[k] ? day[k].toFixed(2) : "—"}</td>
                      <td className="py-1 text-right">{(all[k] || 0).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </Card>

      <Card
        title="GPU 利用率"
        right={
          <span className="text-[11px] text-dim-2">
            {gpuData?.last ? `最近采样 ${hhmm(gpuData.last.ts)}` : "等待首次采样"}
          </span>
        }
      >
        {(() => {
          const rows = gpuData?.days ?? [];
          const last = gpuData?.last;
          const gb = (mb: any) => (mb == null ? "—" : `${(Number(mb) / 1024).toFixed(1)} GB`);
          const hours = Array.from({ length: 24 }, (_, h) => h);
          const hourRows = gpuHourly?.rows ?? [];
          // 横轴小时、纵轴使用率档：格子色相随档位从蓝到红，透明度随该档占比
          const cellStyle = (b: number, v: number) => {
            const hue = 200 - (200 - 8) * (b / 9);
            const a = v > 0 ? 0.12 + 0.82 * (v / 100) : 0;
            return { background: `hsl(${hue} 72% 42% / ${a.toFixed(3)})` };
          };
          if (!rows.length) {
            return (
              <div className="text-[12px] text-dim-2">
                还没有采样数据。Pi 每分钟从算力面（192.168.178.104 · RTX 5090）取一次利用率，
                第一行约 1 分钟后出现；原始采样保留 60 天。
              </div>
            );
          }
          return (
            <div className="text-[12px]">
              <div className="mb-2 flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[11px] text-dim-2">
                <span>算力面 192.168.178.104 · RTX 5090 · 每分钟采样</span>
                {last && (
                  <span>
                    当前 <span className="text-emerald-300">{Number(last.util_pct).toFixed(1)}%</span>
                    <span className="mx-1.5">·</span>
                    显存 {gb(last.mem_used_mb)} / {gb(last.mem_total_mb)}
                  </span>
                )}
              </div>

              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-dim">
                  横轴＝小时 · 纵轴＝使用率档 · 格子＝该小时落在这一档的采样占比（%）
                </span>
                <div className="flex gap-1">
                  {[7, 30].map((d) => (
                    <button
                      key={d}
                      onClick={() => setGpuRange(d)}
                      className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                        gpuRange === d ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
                      }`}
                    >
                      最近 {d} 天
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto pb-1">
                <table className="border-separate border-spacing-[2px] text-[10px]">
                  <thead>
                    <tr>
                      <th className="whitespace-nowrap px-1 text-right font-normal text-dim-2">使用率\小时</th>
                      {hours.map((h) => (
                        <th key={h} className="px-0 text-center font-normal text-dim-2">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {hourRows.map((r) => (
                      <tr key={r.b}>
                        <td className="whitespace-nowrap px-1 text-right tabular-nums text-dim-2">
                          {r.b * 10}–{r.b * 10 + 10}%
                        </td>
                        {r.hours.map((v, h) => (
                          <td key={h} className="p-0">
                            <div
                              className="h-[17px] w-[26px] rounded-[3px] text-center leading-[17px] tabular-nums"
                              style={{
                                ...cellStyle(r.b, v),
                                color: v >= 40 ? "rgba(255,255,255,.95)" : v > 0 ? "rgba(255,255,255,.6)" : "transparent",
                              }}
                              title={`${r.b * 10}–${r.b * 10 + 10}% · ${h} 点 · 占 ${v.toFixed(1)}%${
                                gpuHourly?.hour_totals?.[h] ? `（该小时 ${gpuHourly.hour_totals[h]} 个采样）` : "（该小时无采样）"
                              }`}
                            >
                              {v >= 4 ? Math.round(v) : ""}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {gpuHourly && gpuHourly.samples === 0 && (
                <div className="mt-1 text-[11px] text-dim-2">
                  最近 {gpuRange} 天还没有采样，先攒数据；空白格＝该小时无采样或占比 &lt;4%。
                </div>
              )}

              <div className="mt-3 mb-1 text-[11px] text-dim">每日汇总 · 最近 30 天</div>
              <table className="w-full max-w-[560px]">
                <thead className="text-[11px] text-dim-2">
                  <tr>
                    <th className="text-left font-normal">日期</th>
                    <th className="text-right font-normal">平均利用率</th>
                    <th className="text-right font-normal">峰值</th>
                    <th className="text-right font-normal">显存峰值</th>
                    <th className="text-right font-normal">采样数</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.day} className="border-b border-line/30">
                      <td className="py-1 text-dim">{r.day}</td>
                      <td className="py-1 text-right tabular-nums">{Number(r.avg_util || 0).toFixed(1)}%</td>
                      <td className="py-1 text-right tabular-nums">{Number(r.max_util || 0).toFixed(0)}%</td>
                      <td className="py-1 text-right tabular-nums">{gb(r.max_mem_used_mb)}</td>
                      <td className="py-1 text-right tabular-nums text-dim-2">{r.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })()}
      </Card>

      <Card title="公司发布" extra={`共 ${data.totals.n} 条 · 累计 ${data.totals.views} 播放`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <Stat label="当日条数" value={items.length} />
          <Stat label="已发布" value={published} />
          <Stat label="播放" value={sum.views} />
          <Stat label="点赞 / 转发" value={`${sum.likes} / ${sum.shares}`} />
          <Stat label="成本" value={`${(costData?.items?.length ? costData.items.reduce((a: number, b: any) => a + (Number(b.amount_cny) || 0), 0) : sum.cost).toFixed(2)} 元`} />
          <Stat label="粉丝（目标1000）" value={fansData?.latest?.followers ?? "—"} />
        </div>
      </Card>

      <Card title={`${activeDay ?? "全部"} 明细`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1240px] text-left text-[12px]">
            <thead className="text-[11px] text-dim-2">
              <tr className="border-b border-line/60">
                <th className="py-2 pr-3">题目</th>
                <th className="py-2 pr-3">制作</th>
                <th className="py-2 pr-3">制作生产</th>
                <th className="py-2 pr-3">发布</th>
                <th className="py-2 pr-3">类型</th>
                <th className="py-2 pr-3">平台</th>
                <th className="py-2 pr-3">状态</th>
                <th className="py-2 pr-3">渠道</th>
                <th className="py-2 pr-3">版本</th>
                <th className="py-2 pr-3">理由</th>
                <th className="py-2 pr-3 text-right">播放</th>
                <th className="py-2 pr-3 text-right">点赞</th>
                <th className="py-2 pr-3 text-right">转发</th>
                <th className="py-2 pr-3 text-right">完播率</th>
                <th className="py-2 pr-3 text-right">平均</th>
                <th className="py-2 pr-3 text-right">推荐</th>
                <th className="py-2 pr-3 text-right">关注</th>
                <th className="py-2 text-right">观看 / 曲线</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const ty = TYPE_LABEL[i.type] ?? { t: i.type, c: "#64748b" };
                const st = STATUS[i.status] ?? STATUS.draft;
                const plats = (() => { try { return JSON.parse(i.platforms || "[]"); } catch { return []; } })();
                return (
                  <tr key={i.slug} className="border-b border-line/40">
                    <td className="py-2 pr-3 font-medium">
                      <span className="flex items-center gap-2">
                        {(() => {
                          const src = i.cover || phThumb(String(i.id), (i.title || "视").slice(0, 1));
                          return i.url
                            ? <a href={i.url} target="_blank" rel="noreferrer" className="shrink-0"><img src={src} alt="" className="h-[48px] w-[27px] rounded object-cover" /></a>
                            : <img src={src} alt="" className="h-[48px] w-[27px] shrink-0 rounded object-cover" />;
                        })()}
                        <span className="min-w-0">
                          {i.url ? <a className="hover:text-sky-300" href={i.url} target="_blank" rel="noreferrer">{i.title}</a> : i.title}
                          {(() => {
                            let vs: any[] = [];
                            try { vs = JSON.parse(i.versions_json || "[]"); } catch { vs = []; }
                            if (!vs.length) return null;
                            return (
                              <span className="ml-2 inline-flex gap-1 align-middle">
                                {vs.map((v) => v.url ? (
                                  <a key={v.label} href={v.url} target="_blank" rel="noreferrer"
                                     className={`rounded px-1 py-0.5 text-[10px] ${v.label === i.variant ? "bg-sky-500/25 text-sky-200" : "bg-white/5 text-dim"}`}>{v.label}</a>
                                ) : null)}
                              </span>
                            );
                          })()}
                        </span>
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-dim" title="制作开始时间">{hhmm(i.prod_started_at || i.created_at)}</td>
                    <td className="py-2 pr-3 text-dim" title="从制作开始到成片的耗时">{fmtSpan(i.prod_span_s)}</td>
                    <td className="py-2 pr-3" title="发布时间">
                      {i.published_at
                        ? <span className="text-emerald-300">{hhmm(i.published_at)}</span>
                        : <span className="text-dim-2">—</span>}
                    </td>
                    <td className="py-2 pr-3"><span className="rounded-md px-1.5 py-0.5 text-[11px]" style={{ background: ty.c + "22", color: ty.c }}>{ty.t}</span></td>
                    <td className="py-2 pr-3 text-dim">{plats.map((p: string) => PLATFORM_LABEL[p] ?? p).join(" / ") || "—"}</td>
                    <td className="py-2 pr-3"><span className={`badge ${st.cls}`}>{st.t}</span></td>
                    <td className="py-2 pr-3 text-[11px]">
                      {i.publish_method === "api" ? <span className="text-emerald-300">API</span>
                        : i.publish_method === "ui" ? <span className="text-amber-300">网页</span>
                        : <span className="text-dim-2">—</span>}
                    </td>
                    <td className="py-2 pr-3 text-[11px]">
                      {(() => {
                        let vs: any[] = [];
                        try { vs = JSON.parse(i.versions_json || "[]"); } catch { vs = []; }
                        if (!vs.length) return <span className="text-dim-2">—</span>;
                        return (
                          <span className="flex flex-wrap gap-1">
                            {vs.map((v) => (
                              <a key={v.label} href={v.url || "#"} target="_blank" rel="noreferrer"
                                 className={`rounded px-1.5 py-0.5 ${v.label === i.variant ? "bg-sky-500/25 text-sky-200" : "bg-white/5 text-dim hover:text-sky-300"}`}>
                                {v.label} ▶
                              </a>
                            ))}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-2 pr-3 text-[11px]">
                      {i.selection_json
                        ? <button className="text-sky-300" onClick={() => { let r: any = null; try { r = JSON.parse(i.selection_json!); } catch {} setReasonFor(r ? { ...r, title: i.title, slug: i.slug, made_by: i.made_by } : null); }}>看理由</button>
                        : <span className="text-dim-2">—</span>}
                    </td>
                    <td className="py-2 pr-3 text-right">{i.views || 0}</td>
                    <td className="py-2 pr-3 text-right">{i.likes || 0}</td>
                    <td className="py-2 pr-3 text-right">{i.shares || 0}</td>
                    <td className="py-2 pr-3 text-right">{i.completion_rate != null ? (i.completion_rate * 100).toFixed(1) + "%" : "—"}</td>
                    <td className="py-2 pr-3 text-right">{i.avg_view_s != null ? i.avg_view_s.toFixed(1) + "s" : "—"}</td>
                    <td className="py-2 pr-3 text-right">{i.recommends ?? "—"}</td>
                    <td className="py-2 pr-3 text-right">{i.follows ?? "—"}</td>
                    <td className="py-2 text-right">
                      <span className="flex items-center justify-end gap-2">
                        {i.url ? <a className="text-sky-300" href={i.url} target="_blank" rel="noreferrer">▶</a> : null}
                        {i.video_id ? <button className="text-sky-300" onClick={() => setCurve(curve === i.video_id ? null : i.video_id)}>{curve === i.video_id ? "收起" : "曲线"}</button> : <span className="text-dim-2">—</span>}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!items.length && (
                <tr><td colSpan={18} className="py-6 text-center text-dim-2">这一天还没有视频</td></tr>
              )}
              {curve && (
                <tr><td colSpan={18}><Curve id={curve} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {(() => {
        const r = reviews.find((x) => x.day === activeDay);
        if (!r) return null;
        const block = (title: string, text: string | null) =>
          text ? (
            <div className="mt-3">
              <div className="mb-1 text-[12px] font-medium text-dim">{title}</div>
              <pre className="whitespace-pre-wrap text-[12px] leading-5 text-ink/90">{text}</pre>
            </div>
          ) : null;
        return (
          <Card title={`${activeDay} 复盘与次日计划`}>
            {block("一句话总结", r.summary)}
            {block("原因分析", r.analysis)}
            {block("次日改进计划", r.plan_md)}
            {block("完整复盘", r.review_md)}
          </Card>
        );
      })()}

      {reasonFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setReasonFor(null)}>
          <div className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-xl border border-line bg-panel p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-4">
              <div>
                <div className="text-[13px] font-medium">选版理由 · {reasonFor.chosen}</div>
                <div className="mt-0.5 text-[11px] text-dim-2">{reasonFor.title}</div>
              </div>
              <button className="rounded border border-line px-2 py-1 text-[11px] text-dim" onClick={() => setReasonFor(null)}>关闭</button>
            </div>

            <table className="w-full text-[12px]">
              <thead className="text-[11px] text-dim-2">
                <tr>
                  <th className="py-1 text-left font-normal">版本</th>
                  <th className="py-1 text-left font-normal">制作平台</th>
                  <th className="py-1 text-right font-normal">动作</th>
                  <th className="py-1 text-right font-normal">合理性</th>
                  <th className="py-1 text-right font-normal">时长</th>
                  <th className="py-1 text-right font-normal">电平</th>
                  <th className="py-1 text-right font-normal">综合</th>
                </tr>
              </thead>
              <tbody>
                {(reasonFor.versions || []).map((v: any) => (
                  <tr key={v.label} className={v.label === reasonFor.chosen ? "text-sky-200" : ""}>
                    <td className="py-1">{v.label}{v.label === reasonFor.chosen ? " ✓" : ""}</td>
                    <td className="py-1">{(() => {
                      const lb = String(v.label || "");
                      if (/volc/i.test(lb)) return <span className="text-amber-300">火山</span>;
                      if (/local/i.test(lb)) return <span className="text-sky-300">本地</span>;
                      if (v.made_by === "volc") return <span className="text-amber-300">火山</span>;
                      if (v.made_by === "local") return <span className="text-sky-300">本地</span>;
                      if (/^v\d/.test(lb)) return <span className="text-sky-300">本地</span>;   // 候选版来自本地 H3
                      if (reasonFor.made_by === "volc") return <span className="text-amber-300">火山</span>;
                      if (reasonFor.made_by === "local") return <span className="text-sky-300">本地</span>;
                      return <span className="text-dim-2">—</span>;
                    })()}</td>
                    <td className="py-1 text-right">{v.scores?.motion ?? "—"}</td>
                    <td className="py-1 text-right">{v.scores?.logic ?? "—"}</td>
                    <td className="py-1 text-right">{v.scores?.dur ?? "—"}s</td>
                    <td className="py-1 text-right">{v.scores?.mean_db ?? "—"} dB</td>
                    <td className="py-1 text-right font-medium">{v.scores?.total ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 space-y-2 text-[12px] leading-5">
              <div><span className="text-dim-2">原因：</span>{reasonFor.reason}</div>
              <div><span className="text-dim-2">总结：</span>{reasonFor.summary}</div>
              <div className="text-[11px] text-dim-2">生成于 {reasonFor.generated_at}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
