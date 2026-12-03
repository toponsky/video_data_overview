import { useEffect, useState } from "react";

type Opt = { opt_key: string; url: string; note?: string };
type Item = { id: number; asset_id?: string; line: string; category: string; slug: string; label?: string; options: Opt[]; selected: string | null; selected_at?: string };
type Req = { id: number; category: string; slug: string; note?: string; created_at: string };
type Line = { line: string; items: number; open_requests: number; unselected: number };

const LINE_NAME: Record<string, string> = {
  popo: "婆媳线 · 婚姻里的那些事",
  insight: "生活真相 · 生活里的小真相",
  office: "职场 · 办公室那点事",
  manju: "AI 漫剧",
  mv: "音乐 MV",
};

export default function AssetsPage() {
  const [lines, setLines] = useState<Line[]>([]);
  const [cur, setCur] = useState("popo");
  const [data, setData] = useState<{ items: Item[]; requests: Req[] }>({ items: [], requests: [] });
  const [busy, setBusy] = useState(false);

  const loadLines = () => fetch("/api/assets/lines").then(r => r.json()).then(d => setLines(d.lines || []));
  const load = (line: string) => fetch(`/api/assets?line=${line}`).then(r => r.json()).then(setData);

  useEffect(() => { loadLines(); }, []);
  useEffect(() => { load(cur); }, [cur]);

  const pick = async (it: Item, key: string) => {
    setBusy(true);
    await fetch("/api/assets/select", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ line: it.line, category: it.category, slug: it.slug, opt_key: key }),
    });
    await load(cur); await loadLines(); setBusy(false);
  };

  const isAudio = (u: string) => /\.(wav|mp3|m4a)$/i.test(u);

  return (
    <div className="flex gap-5">
      <aside className="w-56 shrink-0">
        <div className="mb-2 text-[10px] uppercase tracking-widest text-dim-2">故事线</div>
        <div className="space-y-1">
          {lines.map(l => (
            <button key={l.line} onClick={() => setCur(l.line)}
              className={`w-full rounded-lg px-3 py-2 text-left text-[12.5px] ${cur === l.line ? "bg-white/[.08] text-ink" : "text-dim hover:bg-white/[.04]"}`}>
              <div>{LINE_NAME[l.line] || l.line}</div>
              <div className="text-[10.5px] text-dim-2">
                {l.items} 项
                {l.unselected > 0 && <span className="ml-1 text-amber-400">· 未选 {l.unselected}</span>}
                {l.open_requests > 0 && <span className="ml-1 text-red-400">· 待补 {l.open_requests}</span>}
              </div>
            </button>
          ))}
          {!lines.length && <div className="px-3 text-[12px] text-dim-2">暂无资产</div>}
        </div>
      </aside>

      <section className="min-w-0 flex-1">
        <h2 className="mb-1 text-[15px] font-semibold">{LINE_NAME[cur] || cur}</h2>
        <p className="mb-3 text-[11.5px] text-dim-2">点任意候选即选中，下一条生产立即生效。未选中的资产会阻塞生产。</p>

        {data.requests.length > 0 && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/[.06] p-3">
            <div className="text-[12px] text-red-300">待补资产 {data.requests.length} 项（生产已停工）</div>
            <ul className="mt-1 space-y-0.5 text-[11.5px] text-dim">
              {data.requests.map(r => <li key={r.id}>{r.category} / {r.slug} — {r.note || "生产需要"}（{r.created_at}）</li>)}
            </ul>
          </div>
        )}

        <div className="overflow-x-auto rounded-xl border border-line/70">
          <table className="min-w-full text-[12px]">
            <thead className="bg-panel/60 text-dim-2">
              <tr>
                <th className="px-3 py-2 text-left">资产（唯一 ID）</th>
                <th className="px-3 py-2 text-left">类别</th>
                <th className="px-3 py-2 text-left">候选（点选）</th>
                <th className="px-3 py-2 text-left">我的选择</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map(it => (
                <tr key={it.id} className="border-t border-line/50 align-top">
                  <td className="px-3 py-3">
                      <div className="font-medium">{it.slug}</div>
                      <div className="font-mono text-[10.5px] text-dim-2">{it.asset_id || `${it.line}.${it.category}.${it.slug}`}</div>
                    </td>
                  <td className="px-3 py-3 text-dim-2">{it.category}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-2">
                      {it.options.map(o => {
                        const on = it.selected === o.opt_key;
                        return (
                          <button key={o.opt_key} onClick={() => pick(it, o.opt_key)} disabled={busy}
                            className={`rounded-lg border p-1 text-left ${on ? "border-emerald-400 ring-1 ring-emerald-400" : "border-line/70 hover:border-white/30"}`}>
                            {isAudio(o.url)
                              ? <audio controls preload="none" src={o.url} className="w-40" />
                              : <img src={o.url} className="h-[120px] w-[92px] object-cover rounded" />}
                            <div className="mt-1 px-0.5 text-[10.5px] text-dim-2">{o.opt_key}</div>
                          </button>
                        );
                      })}
                      {!it.options.length && <span className="text-dim-2">无候选</span>}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    {it.selected
                      ? <span className="rounded bg-emerald-500/15 px-2 py-1 text-[11.5px] text-emerald-300">{it.selected}</span>
                      : <span className="rounded bg-amber-500/15 px-2 py-1 text-[11.5px] text-amber-300">未选</span>}
                  </td>
                </tr>
              ))}
              {!data.items.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-dim-2">这条线还没有资产</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
