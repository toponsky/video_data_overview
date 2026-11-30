import type { ReactNode } from "react";
import { STATUS } from "../lib/api";

export function Card({ title, hint, right, children, className = "" }: {
  title?: ReactNode; hint?: ReactNode; right?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="mb-1 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-[13.5px] font-semibold tracking-wide">{title}</h2>}
            {hint && <p className="mt-0.5 text-[11.5px] text-dim">{hint}</p>}
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card relative overflow-hidden px-3 py-2.5 sm:px-4 sm:py-3.5">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/40 to-transparent" />
      <div className="kpi-value">{value}</div>
      <div className="stat-label mt-0.5">{label}</div>
      {sub && <div className="mt-0.5 text-[11px] text-dim-2">{sub}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? STATUS.pending;
  return <span className={`badge ${s.cls}`}>{s.txt}</span>;
}

export function Segmented<T extends string>({ options, value, onChange }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 text-[11.5px] transition ${
            value === o.value ? "bg-[#172433] font-semibold text-ink" : "text-dim hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line/80 px-6 py-14 text-center">
      <div className="text-sm font-medium text-ink">{title}</div>
      <div className="max-w-lg text-[12px] leading-relaxed text-dim-2">{children}</div>
    </div>
  );
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl border border-line/60 bg-panel/60" />
      ))}
    </div>
  );
}

export function Bar({ value, max, color = "#38bdf8" }: { value: number; max: number; color?: string }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-[11px] text-dim tabular-nums">{value}</span>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[#0b1219]">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(2, (value / (max || 1)) * 100)}%`, background: color }} />
      </div>
    </div>
  );
}
