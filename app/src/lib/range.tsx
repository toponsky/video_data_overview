import { createContext, useCallback, useContext, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { toDate } from "./dates";

export type Preset = "all" | "7d" | "30d" | "90d" | "custom";
export type Mode = "publish" | "delta";

interface RangeState {
  preset: Preset;
  from: string; // YYYY-MM-DD 或 ""
  to: string;
  setPreset: (p: Exclude<Preset, "custom">) => void;
  setCustom: (from: string, to: string) => void;
  /** 判断某个 ISO 时间是否落在范围内；无日期时仅在「全部」下返回 true */
  inRange: (iso: string | null | undefined) => boolean;
  label: string;
  mode: Mode;
  setMode: (m: Mode) => void;
}

const Ctx = createContext<RangeState | null>(null);

const iso = (d: Date) => d.toISOString().slice(0, 10);

function presetToDates(p: Preset): { from: string; to: string } {
  if (p === "all" || p === "custom") return { from: "", to: "" };
  const days = p === "7d" ? 7 : p === "30d" ? 30 : 90;
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  return { from: iso(from), to: iso(to) };
}

export function RangeProvider({ children }: { children: React.ReactNode }) {
  const [params, setParams] = useSearchParams();

  // 优先级：URL 参数 > 会话内记住的值 > 默认 30 天
  const stored = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("vs-range") : null;
  const storedCustom = typeof sessionStorage !== "undefined" ? sessionStorage.getItem("vs-range-custom") : null;
  let customFrom = "", customTo = "";
  if (storedCustom) { try { ({ from: customFrom, to: customTo } = JSON.parse(storedCustom)); } catch { /* ignore */ } }

  const preset = (params.get("range") as Preset) || (stored as Preset) || "30d";
  const mode = (params.get("mode") as Mode) || "publish";
  const p = presetToDates(preset);
  const from = preset === "custom" ? (params.get("from") || customFrom) : p.from;
  const to = preset === "custom" ? (params.get("to") || customTo) : p.to;

  const update = useCallback((next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) merged.set(k, v); else merged.delete(k);
    }
    setParams(merged, { replace: true });
    if (typeof sessionStorage !== "undefined") {
      if (merged.get("range")) sessionStorage.setItem("vs-range", merged.get("range")!);
      if (merged.get("range") === "custom") {
        sessionStorage.setItem("vs-range-custom", JSON.stringify({ from: merged.get("from") || "", to: merged.get("to") || "" }));
      }
    }
  }, [params, setParams]);

  const setPreset = useCallback((next: Exclude<Preset, "custom">) => {
    update({ range: next, from: "", to: "" });
  }, [update]);

  const setCustom = useCallback((f: string, t: string) => {
    update({ range: "custom", from: f, to: t });
  }, [update]);

  const inRange = useCallback((v: string | null | undefined) => {
    if (!v) return preset === "all" && !from && !to;
    const d = toDate(v);
    if (!d) return false;                       // 非法日期：不进入任何时间筛选
    const t = d.getTime();
    const f = from ? toDate(from + "T00:00:00") : null;
    const e = to ? toDate(to + "T23:59:59") : null;
    if (f && t < f.getTime()) return false;
    if (e && t > e.getTime()) return false;
    return true;
  }, [from, to, preset]);

  const label = useMemo(() => {
    if (preset === "all") return "全部时间";
    if (preset === "7d") return "近 7 天";
    if (preset === "30d") return "近 1 个月";
    if (preset === "90d") return "近 90 天";
    return `${from || "…"} ~ ${to || "…"}`;
  }, [preset, from, to]);

  const setMode = useCallback((m: Mode) => update({ mode: m }), [update]);

  const value = useMemo(
    () => ({ preset, from, to, setPreset, setCustom, inRange, label, mode, setMode }),
    [preset, from, to, setPreset, setCustom, inRange, label, mode, setMode],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRange(): RangeState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useRange must be used inside RangeProvider");
  return v;
}

/** 顶栏用的时间范围控件 */
export function RangeControl({ compact = false }: { compact?: boolean }) {
  const { preset, from, to, setPreset, setCustom, mode, setMode } = useRange();
  const presets: { key: Exclude<Preset, "custom">; label: string }[] = [
    { key: "all", label: "全部" },
    { key: "7d", label: "7 天" },
    { key: "30d", label: "1 个月" },
    { key: "90d", label: "90 天" },
  ];
  const inputCls = "rounded-md border border-line bg-[#0a1119] px-2 py-1 text-[11px] text-ink outline-none focus:border-[#2f5570]";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]">
        {presets.map((p) => (
          <button
            key={p.key}
            onClick={() => setPreset(p.key)}
            className={`px-2.5 py-1 text-[11px] transition ${preset === p.key ? "bg-[#172433] font-semibold text-ink" : "text-dim hover:text-ink"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]" title="publish＝该期间发布的视频；delta＝该期间指标增长">
        {([["publish", "按发布"], ["delta", "增量"]] as [Mode, string][]).map(([k, lab]) => (
          <button
            key={k}
            onClick={() => setMode(k)}
            className={`px-2.5 py-1 text-[11px] transition ${mode === k ? "bg-[#172433] font-semibold text-ink" : "text-dim hover:text-ink"}`}
          >{lab}</button>
        ))}
      </div>
      {!compact && (
        <>
          <input type="date" value={from} onChange={(e) => setCustom(e.target.value, to)} className={inputCls} />
          <span className="text-[11px] text-dim-2">—</span>
          <input type="date" value={to} onChange={(e) => setCustom(from, e.target.value)} className={inputCls} />
        </>
      )}
    </div>
  );
}
