import { useApi, type CompareData } from "../lib/api";
import { Card, Loading, Empty } from "../components/ui";
import { Chart, heatmapOption } from "../components/charts";
import { useRange } from "../lib/range";

export default function ComparePage() {
  const { from, to, label } = useRange();
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const { data, error, loading } = useApi<CompareData>(`/api/compare?${qs.toString()}`);
  if (loading) return <Loading rows={3} />;
  if (error || !data) return <Card title="加载失败">{error}</Card>;

  const tags = data.matrix.map((m) => m.tag);
  const platforms = data.platforms;
  const values: { x: number; y: number; v: number; n: number }[] = [];
  data.matrix.forEach((row, y) => {
    platforms.forEach((p, x) => {
      const c = row.cell[p.id];
      if (c) values.push({ x, y, v: c.index, n: c.n });
    });
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">内容类型 × 平台</h1>
        <p className="mt-1 text-[11.5px] text-dim-2">
          数字＝该组合下所有视频的「平台内播放分位均值」（0–100）。当前范围：{label}。
        </p>
      </div>

      <Card>
        {values.length ? (
          <Chart option={heatmapOption(tags, platforms, values)} height={Math.max(240, tags.length * 56 + 70)} />
        ) : <Empty title="还没有足够的分类样本">等采集器接上更多平台，这里会出现内容类型 × 平台的对比。</Empty>}
      </Card>

      <Card title="读法">
        <p className="text-[11.5px] leading-relaxed text-dim-2">
          · 分位 70 以上＝这类内容在该平台稳定跑赢同平台大多数视频；45 以下＝明显拖后腿。<br />
          · 空格表示该平台还没有这类内容的样本，接入后会自动补上。<br />
          · 样本少（&lt;3 条）时结论不稳，先当趋势看。<br />
          · 当前 {platforms.filter((p) => data.matrix.some((m) => m.cell[p.id])).length} / {platforms.length} 个平台有数据。
        </p>
      </Card>
    </div>
  );
}
