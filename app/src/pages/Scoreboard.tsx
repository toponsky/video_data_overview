import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useApi } from "../lib/api";
import { Card, Loading, Empty } from "../components/ui";

interface Row {
  line: string; score: number; rank: number; produced: number; passed: number; checked: number;
  published: number; platform_full: number; avg_completion: number | null;
  penalties: string[]; reward: string;
}
interface Snapshot {
  label: string; days?: string[]; generated_at: string; rule?: string; rows: Row[];
}

const scoreCls = (s: number) =>
  s >= 80 ? "text-emerald-300" : s >= 60 ? "text-amber-300" : "text-rose-300";
const scoreBg = (s: number) =>
  s >= 80 ? "bg-emerald-500/10 border-emerald-500/30" : s >= 60 ? "bg-amber-500/10 border-amber-500/30" : "bg-rose-500/10 border-rose-500/30";

const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export default function ScoreboardPage() {
  const [sp, setSp] = useSearchParams();
  const { data, error, loading } = useApi<{ items: Snapshot[] }>("/api/scoreboard?limit=30");
  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="加载失败">{error || "没有数据"}</Card>;
  const items = data.items || [];
  if (!items.length) {
    return (
      <div className="space-y-4">
        <Card title="记分卡">
          <Empty title="还没有记分卡">等 `scripts/scoreboard.py` 跑一次并 POST 上来。</Empty>
        </Card>
      </div>
    );
  }

  const dayParam = sp.get("day") || "";
  const cur = items.find((i) => i.label === dayParam) || items[0];
  const setDay = (d: string) => {
    const n = new URLSearchParams(sp);
    if (d) n.set("day", d); else n.delete("day");
    setSp(n);
  };

  const rows = useMemo(() => [...(cur.rows || [])].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)), [cur]);
  const trend = useMemo(() => [...items].reverse().map((i) => {
    const rs = i.rows || [];
    const avg = rs.length ? rs.reduce((a, r) => a + (r.score || 0), 0) / rs.length : 0;
    return { label: i.label.slice(5), avg: Math.round(avg) };
  }), [items]);

  return (
    <div className="space-y-4">
      <Card
        title="各组记分卡"
        hint={`数据生成时间 ${new Date(cur.generated_at).toLocaleString("zh-CN", { timeZone: "Europe/Dublin" })}`}
        right={
          <select
            value={cur.label}
            onChange={(e) => setDay(e.target.value)}
            className="rounded-lg border border-line bg-[#0a1119] px-2 py-1 text-[11.5px] text-dim"
          >
            {items.map((i) => (
              <option key={i.label} value={i.label}>{i.label}</option>
            ))}
          </select>
        }
      >
        {cur.rule && <div className="mb-2 text-[11px] leading-relaxed text-dim-2">口径：{cur.rule}</div>}
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-[10.5px] uppercase tracking-wider text-dim-2">
                <th className="px-2 py-1.5 text-left">排名</th>
                <th className="px-2 py-1.5 text-left">组</th>
                <th className="px-2 py-1.5 text-right">得分</th>
                <th className="px-2 py-1.5 text-right">产出</th>
                <th className="px-2 py-1.5 text-right">过闸</th>
                <th className="px-2 py-1.5 text-right">发布齐</th>
                <th className="px-2 py-1.5 text-right">完播</th>
                <th className="px-2 py-1.5 text-left">奖励</th>
                <th className="px-2 py-1.5 text-left">惩罚</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line} className="border-t border-line/40 align-top">
                  <td className="px-2 py-2 font-mono text-dim-2">#{r.rank}</td>
                  <td className="px-2 py-2 font-medium text-ink">{r.line}</td>
                  <td className="px-2 py-2 text-right">
                    <span className={`inline-block rounded-md border px-2 py-0.5 font-mono ${scoreBg(r.score)} ${scoreCls(r.score)}`}>
                      {r.score?.toFixed(1)}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-dim">{r.produced}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-dim">{r.passed}/{r.checked}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-dim">{r.platform_full}/{r.published}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-dim">{pct(r.avg_completion)}</td>
                  <td className="px-2 py-2 text-[11px] text-emerald-200/80">{r.reward || "—"}</td>
                  <td className="px-2 py-2 text-[11px] text-rose-200/80">{(r.penalties || []).join("；") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="最近 30 天（各组平均分）" hint="点日期可切到当天">
        <div className="flex flex-wrap items-end gap-2">
          {trend.map((t) => (
            <button key={t.label} onClick={() => setDay(`2026-${t.label}`)} className="group flex flex-col items-center gap-1">
              <div className="flex h-[90px] w-6 items-end rounded bg-white/[.04]">
                <div
                  className={`w-full rounded ${t.avg >= 80 ? "bg-emerald-400/70" : t.avg >= 60 ? "bg-amber-400/70" : "bg-rose-400/70"}`}
                  style={{ height: `${Math.max(4, Math.min(100, t.avg))}%` }}
                />
              </div>
              <span className="text-[9px] text-dim-2 group-hover:text-ink">{t.label}</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
