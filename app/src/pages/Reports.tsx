import { useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { marked } from "marked";
import { useApi, dt } from "../lib/api";
import { Card, Loading, Empty } from "../components/ui";

const KIND_LABEL: Record<string, string> = {
  "comfyui-daily": "ComfyUI 日报",
};

const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

interface ReportItem {
  id: number; kind: string; slug: string; title: string; summary: string | null;
  tags: string[]; published_at: string; updated_at: string; source: string | null; size: number;
}

interface ListData {
  total: number;
  kinds: { kind: string; n: number; last: string }[];
  items: ReportItem[];
}

interface ReportDetail extends ReportItem {
  body_md: string;
  prev: { slug: string; title: string; published_at: string } | null;
  next: { slug: string; title: string; published_at: string } | null;
}

const day = (iso: string) => iso.slice(8, 10);
const mon = (iso: string) => iso.slice(5, 7);
const weekday = (iso: string) => ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][new Date(iso).getDay()];

marked.setOptions({ gfm: true, breaks: false });

/** 正文里的首个一级标题与页头重复，渲染前去掉 */
function stripLeadingH1(md: string) {
  return md.replace(/^\s*#\s+[^\n]*\n+/, "");
}

function renderMd(md: string) {
  const html = marked.parse(md, { async: false }) as string;
  // 让外链新开窗口
  return html.replace(/<a href="(https?:[^"]+)"/g, '<a target="_blank" rel="noreferrer" href="$1"');
}

/** 正文区块：给定 slug 直接渲染一篇日报（列表页和详情页共用） */
function ReportBody({ slug, compact = false }: { slug: string; compact?: boolean }) {
  const { data, error, loading } = useApi<ReportDetail>(`/api/reports/${encodeURIComponent(slug)}`);

  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="没找到这篇日报">{error ?? "可能已被删除"}</Card>;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-dim-2">
          {!compact && <Link to="/reports" className="hover:text-ink">← 全部日报</Link>}
          <span className="chip">{kindLabel(data.kind)}</span>
          <span>发布 {dt(data.published_at)}</span>
          {data.tags.map((t) => <span key={t}>#{t}</span>)}
        </div>
        <h1 className="mt-2 text-[20px] font-semibold leading-snug">{data.title}</h1>
        {data.summary && <p className="mt-1.5 text-[12.5px] leading-relaxed text-dim">{data.summary}</p>}
      </Card>

      <Card>
        <article className="md" dangerouslySetInnerHTML={{ __html: renderMd(stripLeadingH1(data.body_md)) }} />
      </Card>

      <div className="flex flex-wrap justify-between gap-3 text-[11.5px]">
        {data.prev ? (
          <Link to={`/reports/${data.prev.slug}`} className="text-dim hover:text-ink">← 上一期 {data.prev.slug}</Link>
        ) : <span />}
        {data.next ? (
          <Link to={`/reports/${data.next.slug}`} className="text-dim hover:text-ink">下一期 {data.next.slug} →</Link>
        ) : <span />}
      </div>
    </div>
  );
}

export function ReportsList() {
  const [sp, setSp] = useSearchParams();
  const { data, error, loading } = useApi<ListData>("/api/reports");

  // 每天取一篇（同日多篇时取最新那篇）
  const days = useMemo(() => {
    const map = new Map<string, ReportItem>();
    for (const it of data?.items ?? []) {
      const d = String(it.published_at ?? "").slice(0, 10);
      if (d && !map.has(d)) map.set(d, it);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [data]);

  if (loading && !data) return <Loading rows={4} />;
  if (error) return <Card title="加载失败">{error}</Card>;
  if (!days.length) {
    return (
      <div className="space-y-4">
        <Card title="日报"><Empty title="还没有日报">每天 08:00 会自动生成一份并归档在这里。</Empty></Card>
      </div>
    );
  }

  const want = sp.get("date") || "";
  const selected = days.find(([d]) => d === want) ?? days[0];
  const [selDay, selItem] = selected;

  const setDay = (d: string) => {
    const next = new URLSearchParams(sp);
    if (d) next.set("date", d); else next.delete("date");
    setSp(next);
  };

  const idx = days.findIndex(([d]) => d === selDay);
  const prevDay = days[idx + 1]?.[0];
  const nextDay = days[idx - 1]?.[0];

  return (
    <div className="space-y-4">
      <Card
        title="按天查看"
        hint={`共 ${days.length} 天有日报 · 一天一篇，直接看正文`}
        right={
          <div className="flex overflow-hidden rounded-lg border border-line bg-[#0a1119]">
            <button
              disabled={!prevDay}
              onClick={() => prevDay && setDay(prevDay)}
              className="px-2.5 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >上一天</button>
            <button
              disabled={!nextDay}
              onClick={() => nextDay && setDay(nextDay)}
              className="border-l border-line px-2.5 py-1.5 text-[11px] text-dim transition hover:text-ink disabled:opacity-30"
            >下一天</button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-2">
          {days.map(([d, it]) => (
            <button
              key={d}
              onClick={() => setDay(d)}
              title={it.title}
              className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
                d === selDay ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
              }`}
            >
              {d.slice(5)}
            </button>
          ))}
        </div>
      </Card>

      <ReportBody slug={selItem.slug} compact />
    </div>
  );
}

export function ReportDetail() {
  const { slug = "" } = useParams();
  return <ReportBody slug={slug} />;
}
