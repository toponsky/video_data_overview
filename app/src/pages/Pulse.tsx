import { useSearchParams } from "react-router-dom";
import { useApi } from "../lib/api";
import { Card, Loading, Empty } from "../components/ui";

interface PulseItem {
  rank: number;
  title: string | null;
  author: string | null;
  fans: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
  plays: number | null;
  duration_s: number | null;
  ratio: number | null;
  url: string | null;
  cover: string | null;
  published_at: string | null;
  video_id: string;
}

interface PulsePlatform {
  id: string;
  label: string;
  color: string;
  items: PulseItem[];
}

interface PulseSummary {
  scanned_at: string;
  totals: { items: number; videos: number; keywords: number; platforms: number };
  per_platform: { id: string; label: string; n: number; avg_ratio: number; avg_likes: number }[];
  best: { author: string; platform: string; ratio: number; likes: number; fans: number; url: string; title: string } | null;
  top_combo: { kw: string; pid: string; avg: number; n: number } | null;
  weak_combo: { kw: string; pid: string; avg: number; n: number } | null;
  missing_fans: number;
  lines: string[];
}

interface Advice { text: string; src: "数据" | "经验" }

interface PulseAnalysis {
  duration: { name: string; n: number; median_ratio: number }[];
  fans: { name: string; n: number; median_ratio: number }[];
  per_platform: { id: string; label: string; n: number; median_ratio: number; median_dur: number }[];
  stats: {
    med_dur: number; med_fans: number; low_fan_share: number; share_per_like: number;
    collect_per_like: number; tag_pct: number; digit_pct: number; q_pct: number;
    avg_title: number; avg_likes: number;
  };
  rules: Advice[];
  playbook: Advice[];
  gaps: Advice[];
  own: { id: string; label: string; n: number; avg_views: number; max_views: number }[];
  our_films: { name: string; dur: number; form: string; source: string; subs: string; hook: string }[];
}

interface PulseData {
  date: string;
  dates: string[];
  keywords: { keyword: string; platforms: PulsePlatform[] }[];
  summary: PulseSummary | null;
  analysis: PulseAnalysis | null;
  health: { cells: number; ok_cells: number; failed_cells: number; errors: string[]; quota: boolean; status: string; page_data_from: string | null; api_calls: number | null; budget: number | null; cost_usd: number | null } | null;
  filter: { hours: number; kept: number; total: number } | null;
  brief: {
    target_seconds: [number, number];
    target_source: string;
    keywords_rank: { keyword: string; n: number; median_ratio: number }[];
    title_rules: { hashtag_pct: number; digit_pct: number; question_pct: number; avg_len: number };
    examples: { platform: string; title: string; ratio: number; likes: number; fans: number | null; url: string | null }[];
    lines: string[];
    prompt_block: string;
  } | null;
  platforms: { id: string; label: string; color: string }[];
}

const n = (v: number | null | undefined) =>
  v == null ? "—" : v >= 1e8 ? (v / 1e8).toFixed(1) + "亿" : v >= 1e4 ? (v / 1e4).toFixed(1) + "万" : String(Math.round(v));

const secs = (s: number | null | undefined) => (s == null || !s ? "—" : `${Math.round(s)}s`);

export default function PulsePage() {
  const [sp, setSp] = useSearchParams();
  const date = sp.get("date") || "";
  // 默认「近 24 小时」：没带参数时按 24 算，点「不限」才显式写 hours=0
  const hours = sp.get("hours") ?? "24";
  const qs = new URLSearchParams();
  if (date) qs.set("date", date);
  if (hours) qs.set("hours", hours);
  const { data, error, loading } = useApi<PulseData>(`/api/pulse${qs.toString() ? "?" + qs.toString() : ""}`);

  if (loading) return <Loading rows={4} />;
  if (error || !data) return <Card title="加载失败">{error || "没有数据"}</Card>;
  if (!data.keywords.length) {
    return (
      <Card title="还没有热榜数据">
        <Empty title="今天还没扫描">
          运行 <code className="text-sky-300">scripts/pulse-scan.py</code> 抓一次，这里就会出现各平台 Top10。
        </Empty>
      </Card>
    );
  }

  const setDate = (d: string) => {
    const next = new URLSearchParams(sp);
    if (d) next.set("date", d); else next.delete("date");
    setSp(next);
  };

  const setHours = (h: string) => {
    const next = new URLSearchParams(sp);
    if (h) next.set("hours", h); else next.delete("hours");
    setSp(next);
  };
  const HOUR_FILTERS: [string, string][] = [["0", "不限"], ["24", "近 24 小时"], ["72", "近 3 天"]];

  const activeDay = date || data.date;

  return (
    <div className="space-y-5">
      <Card title="按天查看" hint={`共 ${data.dates.length} 天有热榜快照 · 当前 ${activeDay}`}>
        <div className="flex flex-wrap gap-2">
          {data.dates.map((d) => (
            <button
              key={d}
              onClick={() => setDate(d)}
              className={`rounded-lg border px-3 py-1.5 text-[12px] tabular-nums transition ${
                d === activeDay ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
              }`}
            >
              {d.slice(5)}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-dim-2">发布时间</span>
          {HOUR_FILTERS.map(([v, label]) => (
            <button
              key={v || "all"}
              onClick={() => setHours(v)}
              className={`rounded-lg border px-3 py-1.5 text-[12px] transition ${
                (hours || "0") === v ? "border-sky-400/50 bg-sky-400/10 text-ink" : "border-line text-dim hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
          {data.filter?.hours ? (
            <span className="text-[11px] text-dim-2">
              命中 {data.filter.kept}/{data.filter.total} 条 · 没命中的格子说明这段时间没新发布
            </span>
          ) : null}
        </div>
      </Card>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">平台热榜 · Top 5</h1>
          <p className="mt-1 text-[11.5px] text-dim-2">
            4 个关键词 × 3 个平台，每格取前 5，按「赞粉比 = 点赞 ÷ 粉丝」排序。快照日：{data.date}{data.filter?.hours ? ` · 仅看发布 ≤ ${data.filter.hours} 小时` : ""}
            {data.summary?.scanned_at ? ` · 扫描于 ${new Date(data.summary.scanned_at).toLocaleString("zh-CN", { timeZone: "Europe/Dublin" })}` : ""}
            {data.health?.api_calls != null
              ? ` · 本次调用 ${data.health.api_calls}/${data.health.budget} 次 API${data.health.cost_usd != null ? `（约 $${data.health.cost_usd.toFixed(2)}）` : ""}`
              : ""}
          </p>
        </div>
      </div>

      {data.health && data.health.status !== "ok" && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[.07] px-4 py-3">
          <div className="text-[12px] font-medium text-amber-300">
            {data.health.status === "failed"
              ? "今天的自动扫描失败了，页面显示的是上一份数据"
              : `本次扫描不完整：${data.health.failed_cells}/${data.health.cells} 个格子没抓到`}
            {data.health.quota ? "（tikhub 余额不足 HTTP 402）" : ""}
          </div>
          <div className="mt-1 text-[11px] leading-relaxed text-amber-200/80">
            {data.health.page_data_from && (
              <div>页面数据来自 {new Date(data.health.page_data_from).toLocaleString("zh-CN", { timeZone: "Europe/Dublin" })} 的扫描，未被覆盖。</div>
            )}
            {data.health.quota && <div>充值后可手动补跑：<code className="font-mono">sudo systemctl start pulse-scan.service</code></div>}
            {data.health.errors.length > 0 && !data.health.quota && (
              <div className="font-mono text-[10px]">{data.health.errors.join(" · ")}</div>
            )}
          </div>
        </div>
      )}

      {data.summary && (
        <Card title="每日总结分析" hint={`${data.summary.totals.items} 条入榜 · ${data.summary.totals.videos} 个视频`}>
          <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-dim">
            {data.summary.lines.map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-sky-400/70" />
                <span>{l}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {data.summary.per_platform.map((p) => (
              <div key={p.id} className="rounded-lg border border-line/60 bg-white/[.02] px-3 py-2">
                <div className="text-[10.5px] uppercase tracking-wider text-dim-2">{p.label}</div>
                <div className="mt-0.5 font-mono text-[15px] text-ink">{p.avg_ratio}</div>
                <div className="text-[10.5px] text-dim-2">平均赞粉比 · {p.n} 条</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {data.brief && (
        <Card
          title="今日生产 Brief（喂给翻拍 agent）"
          hint={`目标 ${data.brief.target_seconds[0]}–${data.brief.target_seconds[1]} 秒 · 依据 ${data.brief.target_source}`}
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <ul className="space-y-1.5 text-[12px] leading-relaxed text-dim">
                {data.brief.lines.map((l, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-emerald-400/70" />
                    <span>{l}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 rounded-lg border border-line/50 bg-black/20 p-2.5">
                <div className="mb-1 text-[9.5px] uppercase tracking-wider text-dim-2">直接拼进 system prompt</div>
                <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-emerald-200/80">
{data.brief.prompt_block}
                </pre>
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-[10.5px] uppercase tracking-wider text-dim-2">今天最值得抄的 5 个标题</div>
              <ul className="space-y-1.5">
                {data.brief.examples.map((e, i) => (
                  <li key={i} className="flex items-start gap-2 text-[11px]">
                    <span className="mt-[2px] shrink-0 rounded bg-white/[.06] px-1 py-[1px] font-mono text-[9px] text-dim">{e.platform}</span>
                    <a href={e.url || "#"} target="_blank" rel="noreferrer" className="flex-1 text-dim hover:text-sky-300" title={e.title || ""}>
                      {e.title || "(无标题)"}
                    </a>
                    <span className="shrink-0 font-mono text-[10px] text-sky-300">{e.ratio}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 text-[10.5px] leading-relaxed text-dim-2">
                标题只是参考，别照抄——把结构（数字/反问/反转）抽出来，换掉具体内容。
              </div>
            </div>
          </div>
        </Card>
      )}

      {data.analysis && (
        <>
          <div className="grid gap-3 xl:grid-cols-2">
            <Card title="什么样的视频容易火" hint="今日入榜样本里算出来的">
              <AdviceList items={data.analysis.rules} />
            </Card>
            <Card title="应该怎么拍" hint="承接上面的结论">
              <AdviceList items={data.analysis.playbook} />
            </Card>
          </div>

          <div className="grid gap-3 xl:grid-cols-3">
            <Card title="时长 × 赞粉比">
              <MiniBars rows={data.analysis.duration} />
              <p className="mt-2 text-[10.5px] text-dim-2">中位数；样本少于 10 条的档位不据此下结论。</p>
            </Card>
            <Card title="粉丝量 × 赞粉比">
              <MiniBars rows={data.analysis.fans} />
              <p className="mt-2 text-[10.5px] text-dim-2">粉丝越少赞粉比越高是数学必然，重点看低粉档有没有量。</p>
            </Card>
            <Card title="互动结构">
              <div className="space-y-2 text-[12px]">
                <Row k="每 1 赞的转发" v={data.analysis.stats.share_per_like} />
                <Row k="每 1 赞的收藏" v={data.analysis.stats.collect_per_like} />
                <Row k="标题带 # 的比例" v={`${data.analysis.stats.tag_pct}%`} />
                <Row k="标题带数字" v={`${data.analysis.stats.digit_pct}%`} />
                <Row k="疑问/反问标题" v={`${data.analysis.stats.q_pct}%`} />
                <Row k="标题平均字数" v={data.analysis.stats.avg_title} />
              </div>
            </Card>
          </div>

          <Card title="和现在的作品比 · 有没有能提升的" hint="左边是你号里的真实数据，右边是今天的入榜样本">
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <div className="mb-1.5 text-[10.5px] uppercase tracking-wider text-dim-2">你的号（全站历史）</div>
                <table className="w-full text-[11.5px]">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-dim-2">
                      <th className="py-1 text-left">平台</th>
                      <th className="py-1 text-right">条数</th>
                      <th className="py-1 text-right">均播</th>
                      <th className="py-1 text-right">最高播</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.analysis.own.map((o) => (
                      <tr key={o.id} className="border-t border-line/40">
                        <td className="py-1">{o.label}</td>
                        <td className="py-1 text-right font-mono text-dim">{o.n}</td>
                        <td className="py-1 text-right font-mono">{o.avg_views.toLocaleString()}</td>
                        <td className="py-1 text-right font-mono text-dim">{o.max_views.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mb-1.5 mt-4 text-[10.5px] uppercase tracking-wider text-dim-2">我们这两天做的样片（未发布）</div>
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-dim-2">
                      <th className="py-1 text-left">片子</th>
                      <th className="py-1 text-right">时长</th>
                      <th className="py-1 text-left">形式</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.analysis.our_films.map((f) => (
                      <tr key={f.name} className="border-t border-line/40">
                        <td className="max-w-[170px] truncate py-1" title={`${f.source} · 字幕：${f.subs} · 开头：${f.hook}`}>{f.name}</td>
                        <td className="py-1 text-right font-mono">{f.dur}s</td>
                        <td className="py-1 text-dim">{f.form}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <div className="mb-1.5 text-[10.5px] uppercase tracking-wider text-dim-2">差距与可提升项</div>
                <AdviceList items={data.analysis.gaps} />
              </div>
            </div>
          </Card>
        </>
      )}

      {data.keywords.map((kw) => (
        <div key={kw.keyword} className="space-y-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[14px] font-semibold text-ink">{kw.keyword}</h2>
            <span className="text-[10.5px] text-dim-2">
              {kw.platforms.reduce((a, p) => a + p.items.length, 0)} 条
            </span>
          </div>
          <div className="grid gap-3 xl:grid-cols-3">
            {kw.platforms.map((p) => (
              <Card key={p.id} title={p.label} hint={`${p.items.length} 条`} className="overflow-hidden">
                {p.items.length === 0 ? (
                  <div className="py-4 text-center text-[11.5px] text-dim-2">{data.filter?.hours ? `近 ${data.filter.hours} 小时该平台无新发布` : "该平台本词无达标内容"}</div>
                ) : (
                  <div className="-mx-1">
                    <table className="w-full">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-wider text-dim-2">
                          <th className="px-1 py-1.5 text-left">#</th>
                          <th className="px-1 py-1.5 text-left">内容</th>
                          <th className="px-1 py-1.5 text-right">赞</th>
                          <th className="px-1 py-1.5 text-right">赞粉比</th>
                          <th className="px-1 py-1.5 text-right">转</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.items.map((it) => (
                          <tr key={it.video_id} className="border-t border-line/40 align-top">
                            <td className="px-1 py-1.5 font-mono text-[10.5px] text-dim-2">{it.rank}</td>
                            <td className="px-1 py-1.5">
                              <a
                                href={it.url || "#"}
                                target="_blank"
                                rel="noreferrer"
                                className="block max-w-[165px] truncate text-[11px] text-ink hover:text-sky-300"
                                title={it.title || ""}
                              >
                                {it.title || "(无标题)"}
                              </a>
                              <div className="truncate text-[9.5px] text-dim-2" title={`${it.author || ""} · 粉丝 ${n(it.fans)} · 时长 ${secs(it.duration_s)}`}>
                                {it.author || "—"} · 粉 {n(it.fans)} · {secs(it.duration_s)}
                                {it.plays ? ` · 播 ${n(it.plays)}` : ""}
                              </div>
                            </td>
                            <td className="px-1 py-1.5 text-right">
                              <div className="font-mono text-[10.5px] text-ink">{n(it.likes)}</div>
                              <div className="whitespace-nowrap font-mono text-[9px] text-dim-2">藏{n(it.collects)} 评{n(it.comments)}</div>
                            </td>
                            <td className="px-1 py-1.5 text-right font-mono text-[10.5px] text-sky-300">
                              {it.ratio == null ? "—" : it.ratio >= 1 ? it.ratio.toFixed(1) : it.ratio.toFixed(2)}
                            </td>
                            <td className="px-1 py-1.5 text-right font-mono text-[10.5px] text-dim">{n(it.shares)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}


function AdviceList({ items }: { items: { text: string; src: "数据" | "经验" }[] }) {
  return (
    <ul className="space-y-2 text-[12px] leading-relaxed text-dim">
      {items.map((it, i) => (
        <li key={i} className="flex gap-2">
          <span
            className={`mt-[3px] shrink-0 rounded px-1 py-[1px] text-[9px] font-medium ${
              it.src === "数据" ? "bg-sky-400/15 text-sky-300" : "bg-amber-400/15 text-amber-300"
            }`}
          >
            {it.src}
          </span>
          <span>{it.text}</span>
        </li>
      ))}
    </ul>
  );
}

function MiniBars({ rows }: { rows: { name: string; n: number; median_ratio: number }[] }) {
  const max = Math.max(...rows.map((r) => r.median_ratio), 0.1);
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.name} className="flex items-center gap-2">
          <span className="w-[62px] shrink-0 font-mono text-[10.5px] text-dim-2">{r.name}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[.05]">
            <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400"
                 style={{ width: `${Math.max((r.median_ratio / max) * 100, 2)}%` }} />
          </div>
          <span className="w-[52px] shrink-0 text-right font-mono text-[10.5px] text-ink">{r.median_ratio}</span>
          <span className="w-[34px] shrink-0 text-right font-mono text-[9.5px] text-dim-2">{r.n}条</span>
        </div>
      ))}
    </div>
  );
}

function Row({ k, v }: { k: string; v: number | string }) {
  return (
    <div className="flex items-baseline justify-between border-b border-line/30 pb-1">
      <span className="text-[11.5px] text-dim-2">{k}</span>
      <span className="font-mono text-[12px] text-ink">{v}</span>
    </div>
  );
}
