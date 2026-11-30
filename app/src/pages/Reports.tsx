import { useState } from "react";
import { Link, useParams } from "react-router-dom";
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

export function ReportsList() {
  const [q, setQ] = useState("");
  const path = q.trim() ? `/api/reports?q=${encodeURIComponent(q.trim())}` : "/api/reports";
  const { data, error, loading } = useApi<ListData>(path);

  if (loading && !data) return <Loading rows={4} />;
  if (error) return <Card title="加载失败">{error}</Card>;

  const items = data?.items ?? [];
  const kinds = data?.kinds ?? [];

  return (
    <div className="space-y-4">
      <Card
        title="日报"
        hint="按发布时间倒序 · 点开看全文 · 支持搜索"
        right={
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜关键词，如「H3」「白板」"
            className="w-52 rounded-lg border border-line bg-[#0a1119] px-3 py-1.5 text-[12px] text-ink outline-none placeholder:text-dim-2 focus:border-sky-500/50"
          />
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {kinds.map((k) => (
            <span key={k.kind} className="chip">
              {kindLabel(k.kind)} · {k.n} 期
            </span>
          ))}
          {data && <span className="ml-auto text-[11px] text-dim-2">共 {data.total} 条</span>}
        </div>
      </Card>

      {items.length === 0 ? (
        <Empty title="还没有日报">每天 08:00 会自动生成一份并归档在这里。</Empty>
      ) : (
        <div className="space-y-2">
          {items.map((r) => (
            <Link
              key={r.id}
              to={`/reports/${r.slug}`}
              className="group flex items-start gap-4 rounded-xl border border-line/80 bg-panel/50 px-4 py-3 transition hover:border-sky-500/40 hover:bg-panel"
            >
              <div className="w-12 shrink-0 text-center">
                <div className="text-[19px] font-semibold leading-none tabular-nums">{day(r.published_at)}</div>
                <div className="mt-1 text-[10px] text-dim-2">{mon(r.published_at)}月 {weekday(r.published_at)}</div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[13.5px] font-medium text-ink group-hover:text-sky-300">{r.title}</span>
                  <span className="chip">{kindLabel(r.kind)}</span>
                  {r.tags.map((t) => <span key={t} className="text-[10.5px] text-dim-2">#{t}</span>)}
                </div>
                {r.summary && <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-dim">{r.summary}</p>}
                <div className="mt-1 text-[10.5px] text-dim-2">
                  发布 {dt(r.published_at)}
                  {r.updated_at && r.updated_at.slice(0, 16) !== r.published_at.slice(0, 16) && ` · 更新 ${dt(r.updated_at)}`}
                  {r.size ? ` · ${Math.round(r.size / 100) / 10}k 字` : ""}
                </div>
              </div>
              <span className="mt-1 shrink-0 text-[11px] text-dim-2 group-hover:text-sky-300">阅读 →</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportDetail() {
  const { slug = "" } = useParams();
  const { data, error, loading } = useApi<ReportDetail>(`/api/reports/${encodeURIComponent(slug)}`);

  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="没找到这篇日报">{error ?? "可能已被删除"}</Card>;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-dim-2">
          <Link to="/reports" className="hover:text-ink">← 全部日报</Link>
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
