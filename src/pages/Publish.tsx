import { useApi, fmt, dt, type Status } from "../lib/api";
import { Card, Stat, Loading } from "../components/ui";
import { Chart, publishLineOption, successRateOption, errorBarOption } from "../components/charts";
import { useRange } from "../lib/range";

interface PubEvent {
  id: string; platform: string; day: string; started_at: string | null; finished_at: string | null;
  title: string | null; status: "success" | "failed" | "pending"; error: string | null; url: string | null; attempt: number;
}
interface PubData {
  days: { day: string; total: number; ok: number; bad: number; platforms: Record<string, { n: number; ok: number; bad: number; pending: number; retries: number }> }[];
  events: PubEvent[];
  totals: { attempts: number; ok: number; bad: number; retries: number; days: number };
}

const PLATFORMS: Record<string, { label: string; color: string }> = {
  youtube: { label: "YouTube", color: "#ff4444" },
  channels: { label: "视频号", color: "#07c160" },
  douyin: { label: "抖音", color: "#00f2ea" },
  xhs: { label: "小红书", color: "#ff2442" },
};

export default function Publish() {
  const { inRange, label } = useRange();
  const { data, error, loading } = useApi<PubData>("/api/publish?days=180");
  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  // 按范围过滤（按天粒度）
  const daysInRange = data.days.filter((d) => inRange(d.day));
  const events = data.events.filter((e) => inRange(e.day));
  const sum = (k: "total" | "ok" | "bad") => daysInRange.reduce((a, d) => a + (d[k] || 0), 0);
  const t = {
    attempts: sum("total"),
    ok: sum("ok"),
    bad: sum("bad"),
    retries: daysInRange.reduce((a, d) => a + Object.values(d.platforms).reduce((x: number, pp: any) => x + (pp.retries || 0), 0), 0),
    days: daysInRange.length,
  };
  const rate = t.attempts ? Math.round((t.ok / t.attempts) * 100) : 0;

  const asc = [...daysInRange].sort((a, b) => (a.day > b.day ? 1 : -1));
  const days = asc.map((d) => d.day.slice(5));
  const series = Object.entries(PLATFORMS).map(([id, p]) => ({
    name: p.label,
    color: p.color,
    data: asc.map((d) => d.platforms[id]?.n ?? 0),
  })).filter((x) => x.data.some((n) => n > 0));
  // 分母只算「有结果」的尝试，未完成的 pending 不计入
  const rates = asc.map((d) => {
    const done = d.ok + d.bad;
    return done ? Math.round((d.ok / done) * 100) : 0;
  });

  const errMap = new Map<string, number>();
  for (const e of events) {
    if (e.status !== "failed") continue;
    const key = (e.error || "未知").replace(/:.*$/, "").slice(0, 28);
    errMap.set(key, (errMap.get(key) ?? 0) + 1);
  }
  const errors = [...errMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">发布记录</h1>
        <p className="mt-1 text-[11.5px] text-dim-2">
          来自发布流程日志（xhs-flow/state）· 每天 04:00 自动发布 · 当前范围：{label} · {t.days} 天有记录
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Stat label="发布尝试" value={fmt(t.attempts)} sub={`${t.days} 天累计`} />
        <Stat label="成功" value={fmt(t.ok)} />
        <Stat label="失败" value={fmt(t.bad)} />
        <Stat label="重试次数" value={fmt(t.retries)} sub={`成功率 ${rate}%`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Card title="每日发布量" hint="按平台拆分；悬停看当天各平台条数">
          {days.length > 1
            ? <Chart option={publishLineOption(days, series)} height={220} />
            : <div className="py-10 text-center text-[12px] text-dim-2">至少需要 2 天数据才能画趋势</div>}
        </Card>
        <Card title="每日成功率" hint="当天所有尝试里成功的比例">
          <Chart option={successRateOption(days, rates)} height={220} />
        </Card>
      </div>

      {errors.length > 0 && (
        <Card title="失败原因分布" hint="按错误码聚合；PAGE_NOT_READY 这类通常是页面没加载完就点了发布">
          <Chart option={errorBarOption(errors)} height={Math.max(140, errors.length * 34 + 30)} />
        </Card>
      )}

      <Card title="每日发布" hint="每格：尝试次数 · 成功/失败；括号内为当日重试次数">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">日期</th>
                {Object.entries(PLATFORMS).map(([id, p]) => <th key={id} className="th">{p.label}</th>)}
                <th className="th">合计</th>
              </tr>
            </thead>
            <tbody>
              {daysInRange.map((d) => (
                <tr key={d.day} className="hover:bg-white/[.03]">
                  <td className="td !text-left font-medium text-ink">{d.day}</td>
                  {Object.keys(PLATFORMS).map((id) => {
                    const c = d.platforms[id];
                    if (!c) return <td key={id} className="td text-dim-2">—</td>;
                    return (
                      <td key={id} className="td">
                        <span className={c.bad ? "text-rose-300" : "text-[#c9d8e7]"}>
                          {c.n}
                        </span>
                        <span className="text-dim-2"> · </span>
                        <span className="text-emerald-300">{c.ok}</span>
                        {c.bad > 0 && <><span className="text-dim-2">/</span><span className="text-rose-300">{c.bad}</span></>}
                        {c.retries > 0 && <span className="ml-1 text-[10.5px] text-amber-300">({c.retries})</span>}
                      </td>
                    );
                  })}
                  <td className="td font-medium">
                    {d.total} <span className="text-dim-2">·</span> <span className="text-emerald-300">{d.ok}</span>
                    {d.bad > 0 && <><span className="text-dim-2">/</span><span className="text-rose-300">{d.bad}</span></>}
                  </td>
                </tr>
              ))}
              {!data.days.length && <tr><td className="td !text-left text-dim-2" colSpan={6}>还没有发布记录</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="发布明细" hint="最近 120 次尝试；失败会记录错误码，重试记在同一条视频的后续记录里">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">时间</th>
                <th className="th !text-left">平台</th>
                <th className="th !text-left">视频</th>
                <th className="th">状态</th>
                <th className="th">次数</th>
                <th className="th !text-left">错误</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const p = PLATFORMS[e.platform] ?? { label: e.platform, color: "#8ea0b5" };
                return (
                  <tr key={e.id} className="hover:bg-white/[.03]">
                    <td className="td !text-left text-[11.5px] text-dim">
                      {e.started_at ? dt(e.started_at) : "—"}
                    </td>
                    <td className="td !text-left"><span style={{ color: p.color }}>●</span> {p.label}</td>
                    <td className="td !text-left max-w-[300px] truncate" title={e.title ?? ""}>
                      {e.url ? <a href={e.url} target="_blank" rel="noreferrer" className="hover:text-sky-300 hover:underline">{e.title ?? "（无标题）"}</a> : (e.title ?? "（无标题）")}
                    </td>
                    <td className="td">
                      {e.status === "success" ? <span className="badge border-emerald-500/40 bg-emerald-500/10 text-emerald-300">成功</span>
                        : e.status === "failed" ? <span className="badge border-rose-500/40 bg-rose-500/10 text-rose-300">失败</span>
                        : <span className="badge border-line text-dim-2">未完成</span>}
                    </td>
                    <td className="td">{e.attempt > 1 ? <span className="text-amber-300">第 {e.attempt} 次</span> : "首次"}</td>
                    <td className="td !text-left text-[11px] text-rose-300/80">{e.error ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
