import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useApi, fmt } from "../lib/api";
import { Card, Stat, Loading, Empty } from "../components/ui";
import { Chart, errorBarOption } from "../components/charts";

interface PubEvent {
  id: string; platform: string; day: string; started_at: string | null; finished_at: string | null;
  title: string | null; status: "success" | "failed" | "pending"; error: string | null; url: string | null; attempt: number;
}
interface PubData {
  days: { day: string; total: number; ok: number; bad: number; platforms: Record<string, { n: number; ok: number; bad: number; pending: number; retries: number }> }[];
  events: PubEvent[];
  totals: { attempts: number; ok: number; bad: number; retries: number; days: number };
  followers?: { followers: number; captured_at: string } | null;
}

const PLATFORMS: Record<string, { label: string; color: string }> = {
  youtube: { label: "YouTube", color: "#ff4444" },
  channels: { label: "视频号", color: "#07c160" },
  douyin: { label: "抖音", color: "#00f2ea" },
  xhs: { label: "小红书", color: "#ff2442" },
};

const hhmm = (iso: string | null) => (iso ? iso.slice(11, 16) : "—");

const STATUS_BADGE: Record<string, { t: string; cls: string }> = {
  success: { t: "成功", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  failed: { t: "失败", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
  pending: { t: "未完成", cls: "border-line text-dim-2" },
};

export default function Publish() {
  const [sp, setSp] = useSearchParams();
  const { data, error, loading } = useApi<PubData>("/api/publish?days=180");

  // 日期倒序，默认最新一天（与公司发布页一致：一次只看一天）
  const days = useMemo(
    () => [...(data?.days ?? [])].sort((a, b) => b.day.localeCompare(a.day)),
    [data],
  );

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

  const events = data.events
    .filter((e) => e.day === selected)
    .sort((a, b) => (a.started_at || "").localeCompare(b.started_at || ""));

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

  const times = [...new Set(events.map((e) => hhmm(e.started_at)).filter((t) => t !== "—"))].sort();

  const dayIndex = days.findIndex((d) => d.day === selected);
  const prevDay = days[dayIndex + 1]?.day;
  const nextDay = days[dayIndex - 1]?.day;

  return (
    <div className="space-y-4">
      <Card
        title="按天查看"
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
              {d.day.slice(5)} <span className="text-dim-2">· {d.total} 次</span>
              {d.bad > 0 && <span className="ml-1 text-rose-300">{d.bad} 失败</span>}
            </button>
          ))}
        </div>
      </Card>

      <Card title="发布总览" hint={`${selected} · 每天 04:00 自动发布 · 共 ${data.totals.days} 天有记录`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <Stat label="当日尝试" value={day.total} sub="含重试" />
          <Stat label="成功" value={day.ok} />
          <Stat label="失败" value={day.bad} />
          <Stat label="重试" value={retries} />
          <Stat label="成功率" value={`${rate}%`} />
          <Stat label="涉及平台" value={platformCount} />
        </div>
      </Card>

      <Card title="平台分布" hint={`${selected} · 各平台发布条数与结果`}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Object.entries(PLATFORMS).map(([id, p]) => {
            const c = day.platforms[id];
            return (
              <div key={id} className="rounded-xl border border-line/60 px-3 py-2.5">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
                  <span className="text-ink">{p.label}</span>
                  <span className="ml-auto text-[11px] text-dim-2">{c ? `${c.n} 次` : "无"}</span>
                </div>
                {c ? (
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="text-lg font-semibold tabular-nums text-emerald-300">{c.ok}</span>
                    <span className="text-[11px] text-dim-2">成功</span>
                    {c.bad > 0 && <span className="text-[11.5px] text-rose-300">/ {c.bad} 失败</span>}
                    {c.pending > 0 && <span className="text-[11px] text-amber-300">/ {c.pending} 未完成</span>}
                  </div>
                ) : (
                  <div className="mt-1.5 text-[11.5px] text-dim-2">当天没有发布</div>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card
        title={`${selected} 发布明细`}
        hint={`${events.length} 条 · 按发布时间排序${times.length ? ` · 发布时刻 ${times.join(" · ")}` : ""}`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-[12px]">
            <thead className="text-[11px] text-dim-2">
              <tr className="border-b border-line/60">
                <th className="py-2 pr-3">时间</th>
                <th className="py-2 pr-3">平台</th>
                <th className="py-2 pr-3">视频</th>
                <th className="py-2 pr-3">结果</th>
                <th className="py-2 pr-3">次数</th>
                <th className="py-2 pr-3">原因</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const p = PLATFORMS[e.platform] ?? { label: e.platform, color: "#8ea0b5" };
                const st = STATUS_BADGE[e.status] ?? STATUS_BADGE.pending;
                return (
                  <tr key={e.id} className="border-b border-line/40">
                    <td className="py-2 pr-3 whitespace-nowrap text-dim">{hhmm(e.started_at)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <span style={{ color: p.color }}>●</span> {p.label}
                    </td>
                    <td className="max-w-[320px] truncate py-2 pr-3" title={e.title ?? ""}>
                      {e.url
                        ? <a href={e.url} target="_blank" rel="noreferrer" className="hover:text-sky-300">{e.title ?? "（无标题）"}</a>
                        : (e.title ?? "（无标题）")}
                    </td>
                    <td className="py-2 pr-3"><span className={`badge ${st.cls}`}>{st.t}</span></td>
                    <td className="py-2 pr-3">{e.attempt > 1 ? <span className="text-amber-300">第 {e.attempt} 次</span> : <span className="text-dim-2">首次</span>}</td>
                    <td className="py-2 pr-3 text-[11px] text-rose-300/80">{e.error ?? ""}</td>
                  </tr>
                );
              })}
              {!events.length && (
                <tr><td colSpan={6} className="py-6 text-center text-dim-2">这一天没有发布记录</td></tr>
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
    </div>
  );
}
