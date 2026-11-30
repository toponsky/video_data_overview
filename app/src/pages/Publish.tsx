import { useSearchParams } from "react-router-dom";
import { useApi, fmt, dt } from "../lib/api";
import { Card, Stat, Loading, Empty } from "../components/ui";
import { Chart, errorBarOption } from "../components/charts";
import ChannelStats from "../components/ChannelStats";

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

const hhmm = (iso: string | null) => (iso ? iso.slice(11, 16) : "—");

function StatusBadge({ s }: { s: PubEvent["status"] }) {
  if (s === "success") return <span className="badge border-emerald-500/40 bg-emerald-500/10 text-emerald-300">成功</span>;
  if (s === "failed") return <span className="badge border-rose-500/40 bg-rose-500/10 text-rose-300">失败</span>;
  return <span className="badge border-line text-dim-2">未完成</span>;
}

export default function Publish() {
  const [sp, setSp] = useSearchParams();
  const dateParam = sp.get("date") || "";
  const { data, error, loading } = useApi<PubData>("/api/publish?days=180");

  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  // 日期倒序，默认最新一天（与热榜页一致：一次只看一天）
  const days = [...data.days].sort((a, b) => b.day.localeCompare(a.day));
  if (!days.length) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold">发布记录</h1>
        <Card><Empty title="还没有发布记录">等发布流程产生日志后，这里会按天展示。</Empty></Card>
      </div>
    );
  }

  const selected = days.some((d) => d.day === dateParam) ? dateParam : days[0].day;
  const day = days.find((d) => d.day === selected)!;
  const events = data.events
    .filter((e) => e.day === selected)
    .sort((a, b) => (a.started_at || "").localeCompare(b.started_at || ""));

  const setDate = (d: string) => {
    const next = new URLSearchParams(sp);
    if (d) next.set("date", d); else next.delete("date");
    setSp(next);
  };

  const retries = Object.values(day.platforms).reduce((a, p) => a + (p.retries || 0), 0);
  const done = day.ok + day.bad;
  const rate = done ? Math.round((day.ok / done) * 100) : 0;

  // 失败原因（当天）
  const errMap = new Map<string, number>();
  for (const e of events) {
    if (e.status !== "failed") continue;
    const key = (e.error || "未知").replace(/:.*$/, "").slice(0, 28);
    errMap.set(key, (errMap.get(key) ?? 0) + 1);
  }
  const errors = [...errMap.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value).slice(0, 8);

  // 当天发布时刻（去重）
  const times = [...new Set(events.map((e) => hhmm(e.started_at)).filter((t) => t !== "—"))].sort();

  const dayIndex = days.findIndex((d) => d.day === selected);
  const prevDay = days[dayIndex + 1]?.day;
  const nextDay = days[dayIndex - 1]?.day;

  return (
    <div className="space-y-4">
      <ChannelStats />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">发布记录</h1>
          <p className="mt-1 text-[11.5px] text-dim-2">
            来自发布流程日志 · 每天 04:00 自动发布 · 当前日期 <span className="text-ink">{selected}</span> · 共 {days.length} 天有记录
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-dim-2">日期</span>
          <select
            value={selected}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-line bg-[#0b1220] px-2.5 py-1.5 text-[12px] text-ink outline-none"
          >
            {days.map((d) => (
              <option key={d.day} value={d.day}>{d.day}</option>
            ))}
          </select>
          <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]">
            <button
              disabled={!prevDay}
              onClick={() => prevDay && setDate(prevDay)}
              className="px-2 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >上一天</button>
            <button
              disabled={!nextDay}
              onClick={() => nextDay && setDate(nextDay)}
              className="border-l border-line px-2 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >下一天</button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Stat label="发布尝试" value={fmt(day.total)} sub="含重试" />
        <Stat label="成功" value={fmt(day.ok)} />
        <Stat label="失败" value={fmt(day.bad)} />
        <Stat label="重试成功" value={fmt(retries)} sub={`成功率 ${rate}%`} />
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {Object.entries(PLATFORMS).map(([id, p]) => {
          const c = day.platforms[id];
          return (
            <div key={id} className="card px-4 py-3.5">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                <span className="text-[#cfe0f0]">{p.label}</span>
                <span className="ml-auto text-[11px] text-dim-2">{c ? `${c.n} 次` : "无"}</span>
              </div>
              {c ? (
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-[20px] font-semibold tabular-nums text-emerald-300">{c.ok}</span>
                  <span className="text-[11px] text-dim-2">成功</span>
                  {c.bad > 0 && <span className="text-[12px] text-rose-300">/ {c.bad} 失败</span>}
                  {c.pending > 0 && <span className="text-[11px] text-amber-300">/ {c.pending} 未完成</span>}
                  {c.retries > 0 && <span className="text-[11px] text-amber-300">（重试 {c.retries}）</span>}
                </div>
              ) : (
                <div className="mt-2 text-[11.5px] text-dim-2">当天没有发布</div>
              )}
            </div>
          );
        })}
      </div>

      <Card title={`${selected} 发布明细`} hint={`${events.length} 条 · 按发布时间排序${times.length ? ` · 发布时刻 ${times.join(" · ")}` : ""}`}>
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th !text-left">时间</th>
                <th className="th !text-left">平台</th>
                <th className="th !text-left">视频</th>
                <th className="th">结果</th>
                <th className="th">次数</th>
                <th className="th !text-left">原因</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const p = PLATFORMS[e.platform] ?? { label: e.platform, color: "#8ea0b5" };
                return (
                  <tr key={e.id} className="hover:bg-white/[.03]">
                    <td className="td !text-left text-[11.5px] text-dim whitespace-nowrap">{hhmm(e.started_at)}</td>
                    <td className="td !text-left whitespace-nowrap"><span style={{ color: p.color }}>●</span> {p.label}</td>
                    <td className="td !text-left max-w-[320px] truncate" title={e.title ?? ""}>
                      {e.url
                        ? <a href={e.url} target="_blank" rel="noreferrer" className="hover:text-sky-300 hover:underline">{e.title ?? "（无标题）"}</a>
                        : (e.title ?? "（无标题）")}
                    </td>
                    <td className="td"><StatusBadge s={e.status} /></td>
                    <td className="td">{e.attempt > 1 ? <span className="text-amber-300">第 {e.attempt} 次</span> : "首次"}</td>
                    <td className="td !text-left text-[11px] text-rose-300/80">{e.error ?? ""}</td>
                  </tr>
                );
              })}
              {!events.length && (
                <tr><td className="td !text-left text-dim-2" colSpan={6}>这一天没有发布记录</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {errors.length > 0 && (
        <Card title="失败原因分布" hint={`${selected} · 按错误码聚合`}>
          <Chart option={errorBarOption(errors)} height={Math.max(140, errors.length * 34 + 30)} />
        </Card>
      )}

      <Card title="哪天有记录" hint="点击日期切换">
        <div className="flex flex-wrap gap-1.5">
          {days.map((d) => {
            const active = d.day === selected;
            const cls = active
              ? "border-sky-400/50 bg-sky-400/10 text-sky-200"
              : d.bad > 0
                ? "border-line bg-[#0b1220] text-[#c9d8e7] hover:border-[#2c3d51]"
                : "border-line bg-[#0b1220] text-dim hover:border-[#2c3d51] hover:text-ink";
            return (
              <button key={d.day} onClick={() => setDate(d.day)}
                className={`rounded-lg border px-2.5 py-1 text-[11.5px] tabular-nums transition ${cls}`}
                title={`${d.day}：${d.total} 次尝试 · ${d.ok} 成功 · ${d.bad} 失败`}>
                {d.day.slice(5)}
                {d.bad > 0 && <span className="ml-1 text-rose-300">·{d.bad}</span>}
              </button>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
