import { useEffect, useState } from "react";

export type Capabilities = Record<string, boolean>;

export interface Video {
  id: string;
  platform_id: string;
  title: string;
  published_at: string | null;
  duration_s: number;
  type: "video" | "short";
  tag: string;
  views: number;
  impressions: number | null;
  ctr: number | null;
  avg_view_s: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  favorites: number | null;
  url: string | null;
  views_pct: number;
  thumb: string | null;
}

export interface Platform {
  id: string;
  label: string;
  label_en: string;
  color: string;
  home: string | null;
  status: "active" | "pending" | "blocked" | "disabled";
  account: string | null;
  period: string | null;
  followers: number | null;
  capabilities: Capabilities;
  notes: string | null;
  login: string | null;
  has_collector: boolean;
  updated_at: string | null;
  videos: Video[];
  totals: {
    views: number;
    videos: number;
    impressions: number | null;
    ctr: number | null;
    engagement: number;
  };
}

export interface Overview {
  platforms: Platform[];
  generated_at: string | null;
  totals: { views: number; videos: number; followers: number; active: number; platforms: number };
  topVideos: (Video & { pid: string; plabel: string; color: string })[];
}

export interface MetricPoint {
  captured_on: string;
  updated_at?: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  favorites: number | null;
}

export interface VideoDetail {
  video: Video;
  history: MetricPoint[];
  delta: { views: number; likes: number; comments: number; shares: number; favorites: number; days: number } | null;
  peers: number;
  median: { views: number; impressions: number; ctr: number };
  rank: number;
  sameTag: Video[];
}

export interface CompareData {
  platforms: { id: string; label: string; color: string }[];
  matrix: { tag: string; cell: Record<string, { n: number; index: number; best: string } | null> }[];
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    get<T>(path)
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [path]);

  return { data, error, loading };
}

/* ---------- 格式化 ---------- */
export const fmt = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : Number(n).toLocaleString("en-US");

export const dur = (s: number | null | undefined) => {
  if (!s) return "—";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
};

export const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

export const STATUS: Record<string, { txt: string; cls: string }> = {
  active: { txt: "已接入", cls: "text-emerald-300 border-emerald-500/40 bg-emerald-500/10" },
  pending: { txt: "待接入", cls: "text-dim-2 border-line" },
  blocked: { txt: "需登录", cls: "text-amber-300 border-amber-500/40 bg-amber-500/10" },
  disabled: { txt: "已停用", cls: "text-dim-2 border-line" },
};

export const cap = (p: Platform | null | undefined, k: string) => !!(p && p.capabilities?.[k]);
