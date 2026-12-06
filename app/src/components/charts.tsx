import { useEffect, useRef } from "react";
import * as echarts from "echarts";

const AXIS = {
  axisLine: { lineStyle: { color: "#1c2836" } },
  axisTick: { show: false },
  axisLabel: { color: "#61748a", fontSize: 10 },
  splitLine: { lineStyle: { color: "rgba(28,40,54,.65)", type: "dashed" as const } },
};

export function Chart({ option, height = 280 }: { option: echarts.EChartsOption; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const inst = chart.current ?? echarts.init(ref.current, undefined, { renderer: "canvas" });
    chart.current = inst;
    inst.setOption(
      {
        backgroundColor: "transparent",
        textStyle: { fontFamily: 'PingFang SC, Hiragino Sans GB, Microsoft YaHei, system-ui, sans-serif' },
        animationDuration: 520,
        ...option,
      },
      true,
    );
    const ro = new ResizeObserver(() => inst.resize());
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [option]);

  return <div ref={ref} style={{ height }} className="w-full" />;
}

/* ---------- 常用图表配方 ---------- */

export const barOption = (items: { name: string; value: number }[], color = "#38bdf8"): echarts.EChartsOption => ({
  grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
  xAxis: {
    type: "value", ...AXIS, splitLine: AXIS.splitLine,
    axisLabel: { ...AXIS.axisLabel, formatter: (v: number) => (v >= 1000 ? v / 1000 + "k" : String(v)) },
  },
  yAxis: {
    type: "category",
    inverse: true,
    data: items.map((i) => i.name),
    ...AXIS,
    axisLabel: { ...AXIS.axisLabel, width: 190, overflow: "truncate", fontSize: 10.5, color: "#c9d8e7" },
    splitLine: { show: false },
  },
  tooltip: {
    trigger: "item",
    backgroundColor: "#0f1722",
    borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
    formatter: (p: any) => `${p.name}<br/><b>${Number(p.value).toLocaleString()}</b> 播放`,
  },
  series: [{
    type: "bar",
    data: items.map((i) => i.value),
    barWidth: 12,
    itemStyle: {
      borderRadius: [0, 4, 4, 0],
      color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
        { offset: 0, color: "#1c7fb5" },
        { offset: 1, color },
      ]),
    },
    label: {
      show: true, position: "right", color: "#8ea0b5", fontSize: 10,
      formatter: (p: any) => Number(p.value).toLocaleString(),
    },
  }],
});

export const donutOption = (items: { name: string; value: number; color: string }[], center?: [string, string]): echarts.EChartsOption => ({
  tooltip: {
    trigger: "item",
    backgroundColor: "#0f1722",
    borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
    formatter: (p: any) => `${p.name}<br/><b>${Number(p.value).toLocaleString()}</b>（${p.percent}%）`,
  },
  title: center ? {
    text: center[0], subtext: center[1], left: "center", top: "42%",
    textStyle: { color: "#e8eff8", fontSize: 20, fontWeight: 650 },
    subtextStyle: { color: "#8ea0b5", fontSize: 10.5 },
    itemGap: 2,
  } : undefined,
  series: [{
    type: "pie",
    radius: ["58%", "80%"],
    center: ["50%", "50%"],
    avoidLabelOverlap: true,
    itemStyle: { borderColor: "#0b1219", borderWidth: 2 },
    label: { show: false },
    data: items.map((i) => ({ name: i.name, value: i.value, itemStyle: { color: i.color } })),
  }],
});

export const gaugeOption = (pct: number): echarts.EChartsOption => ({
  series: [{
    type: "gauge",
    startAngle: 200,
    endAngle: -20,
    min: 0,
    max: 100,
    radius: "92%",
    center: ["50%", "62%"],
    progress: { show: true, width: 12, roundCap: true, itemStyle: { color: pct >= 70 ? "#38bdf8" : pct >= 45 ? "#a78bfa" : "#f472b6" } },
    axisLine: { lineStyle: { width: 12, color: [[1, "#131e29"]] } },
    axisTick: { show: false },
    splitLine: { show: false },
    axisLabel: { show: false },
    pointer: { show: false },
    anchor: { show: false },
    detail: {
      valueAnimation: true,
      offsetCenter: [0, "-6%"],
      fontSize: 26,
      fontWeight: 650,
      color: "#e8eff8",
      formatter: "{value}",
    },
    title: { offsetCenter: [0, "26%"], fontSize: 11, color: "#8ea0b5" },
    data: [{ value: pct, name: "平台内分位" }],
  }],
});

export const heatmapOption = (
  tags: string[],
  platforms: { id: string; label: string }[],
  values: { x: number; y: number; v: number; n: number }[],
): echarts.EChartsOption => ({
  grid: { left: 70, right: 20, top: 24, bottom: 34 },
  tooltip: {
    backgroundColor: "#0f1722",
    borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
    formatter: (p: any) => {
      const d = values[p.dataIndex];
      return `${tags[d.y]} × ${platforms[d.x].label}<br/>分位指数 <b>${d.v}</b> · ${d.n} 条样本`;
    },
  },
  xAxis: {
    type: "category", data: platforms.map((p) => p.label), ...AXIS,
    axisLabel: { ...AXIS.axisLabel, fontSize: 11, color: "#a8bacd" },
    splitLine: { show: false },
  },
  yAxis: {
    type: "category", data: tags, ...AXIS,
    axisLabel: { ...AXIS.axisLabel, fontSize: 11, color: "#dbe7f4" },
    splitLine: { show: false },
  },
  visualMap: {
    min: 0, max: 100, show: false, calculable: false,
    inRange: { color: ["#3b1d33", "#1e2a4a", "#1b4a63", "#2a8fbd"] },
  },
  series: [{
    type: "heatmap",
    data: values.map((v) => [v.x, v.y, v.v]),
    label: {
      show: true,
      color: "#e8eff8",
      fontSize: 13,
      fontWeight: 600,
      formatter: (p: any) => values[p.dataIndex]?.v ?? "",
    },
    itemStyle: { borderRadius: 6, borderColor: "#070a10", borderWidth: 3 },
    emphasis: { itemStyle: { borderColor: "#38bdf8", borderWidth: 2 } },
  }],
});


export const publishOption = (days: { day: string; n: number }[]): echarts.EChartsOption => ({
  grid: { left: 8, right: 12, top: 16, bottom: 26, containLabel: true },
  tooltip: {
    trigger: "axis",
    backgroundColor: "#0f1722", borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
    formatter: (p: any) => `${p[0].axisValue}<br/><b>${p[0].value}</b> 条`,
  },
  xAxis: {
    type: "category", data: days.map((d) => d.day.slice(5)), ...AXIS,
    axisLabel: { ...AXIS.axisLabel, interval: Math.max(0, Math.floor(days.length / 10)) },
    splitLine: { show: false },
  },
  yAxis: { type: "value", ...AXIS, minInterval: 1 },
  series: [{
    type: "bar", data: days.map((d) => d.n), barMaxWidth: 16,
    itemStyle: { borderRadius: [3, 3, 0, 0], color: "#38bdf8", opacity: 0.85 },
  }],
});


export const trendOption = (
  points: { d: string; views: number; likes: number; favorites: number; shares: number }[],
): echarts.EChartsOption => ({
  grid: { left: 8, right: 12, top: 28, bottom: 26, containLabel: true },
  legend: {
    top: 0, right: 0, itemWidth: 10, itemHeight: 10,
    textStyle: { color: "#8ea0b5", fontSize: 10 },
  },
  tooltip: {
    trigger: "axis", backgroundColor: "#0f1722", borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
  },
  xAxis: { type: "category", data: points.map((p) => p.d.slice(5)), ...AXIS, splitLine: { show: false } },
  yAxis: { type: "value", ...AXIS },
  series: [
    { name: "播放", type: "line", smooth: true, symbolSize: 5, data: points.map((p) => p.views), itemStyle: { color: "#38bdf8" }, areaStyle: { opacity: 0.08 } },
    { name: "点赞", type: "line", smooth: true, symbolSize: 4, data: points.map((p) => p.likes), itemStyle: { color: "#f472b6" } },
    { name: "收藏", type: "line", smooth: true, symbolSize: 4, data: points.map((p) => p.favorites), itemStyle: { color: "#a78bfa" } },
    { name: "转发", type: "line", smooth: true, symbolSize: 4, data: points.map((p) => p.shares), itemStyle: { color: "#34d399" } },
  ],
});


/** 多平台发布量折线 */
export const publishLineOption = (
  days: string[],
  series: { name: string; color: string; data: number[] }[],
): echarts.EChartsOption => ({
  grid: { left: 8, right: 14, top: 30, bottom: 24, containLabel: true },
  legend: { top: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: "#8ea0b5", fontSize: 10 } },
  tooltip: { trigger: "axis", backgroundColor: "#0f1722", borderColor: "#24354a", textStyle: { color: "#e8eff8", fontSize: 12 } },
  xAxis: { type: "category", data: days, ...AXIS, boundaryGap: false, splitLine: { show: false } },
  yAxis: { type: "value", ...AXIS, minInterval: 1 },
  series: series.map((s) => ({
    name: s.name, type: "line" as const, smooth: true, symbolSize: 6,
    data: s.data, itemStyle: { color: s.color }, lineStyle: { width: 2 },
  })),
});

/** 每日成功率柱状（百分比） */
export const successRateOption = (days: string[], rates: number[]): echarts.EChartsOption => ({
  grid: { left: 8, right: 14, top: 22, bottom: 24, containLabel: true },
  tooltip: {
    trigger: "axis", backgroundColor: "#0f1722", borderColor: "#24354a",
    textStyle: { color: "#e8eff8", fontSize: 12 },
    formatter: (p: any) => `${p[0].axisValue}<br/>成功率 <b>${p[0].value}%</b>`,
  },
  xAxis: { type: "category", data: days, ...AXIS, splitLine: { show: false } },
  yAxis: {
    type: "value", max: 100, ...AXIS,
    axisLabel: { ...AXIS.axisLabel, formatter: "{value}%" },
  },
  series: [{
    type: "bar", barMaxWidth: 34,
    data: rates.map((r) => ({
      value: r,
      itemStyle: {
        borderRadius: [5, 5, 0, 0],
        color: r >= 90 ? "#34d399" : r >= 60 ? "#fbbf24" : "#f87171",
        opacity: 0.9,
      },
    })),
    label: { show: true, position: "top", color: "#8ea0b5", fontSize: 10, formatter: "{c}%" },
  }],
});

/** 失败原因分布 */
export const errorBarOption = (items: { name: string; value: number }[]): echarts.EChartsOption => ({
  grid: { left: 8, right: 40, top: 8, bottom: 8, containLabel: true },
  tooltip: { trigger: "item", backgroundColor: "#0f1722", borderColor: "#24354a", textStyle: { color: "#e8eff8", fontSize: 12 } },
  xAxis: { type: "value", ...AXIS, minInterval: 1 },
  yAxis: {
    type: "category", inverse: true, data: items.map((i) => i.name), ...AXIS,
    axisLabel: { ...AXIS.axisLabel, fontSize: 10, color: "#c9d8e7", width: 150, overflow: "truncate" },
    splitLine: { show: false },
  },
  series: [{
    type: "bar", barMaxWidth: 14, data: items.map((i) => i.value),
    itemStyle: { borderRadius: [0, 4, 4, 0], color: "#f87171", opacity: 0.85 },
    label: { show: true, position: "right", color: "#8ea0b5", fontSize: 10 },
  }],
});

/** GPU 利用率：某一天的 10 分钟 checkpoint 曲线（横轴 00:00–23:50，没采样断开） */
export const gpuDayLineOption = (avgs: (number | null)[], totals: number[]): echarts.EChartsOption => {
  const labels = Array.from({ length: 144 }, (_, i) =>
    `${String(Math.floor(i / 6)).padStart(2, "0")}:${String((i % 6) * 10).padStart(2, "0")}`);
  return {
    grid: { left: 42, right: 14, top: 14, bottom: 24 },
    tooltip: {
      trigger: "axis",
      backgroundColor: "#0f1722",
      borderColor: "#24354a",
      textStyle: { color: "#e8eff8", fontSize: 12 },
      formatter: (ps: any) => {
        const p = Array.isArray(ps) ? ps[0] : ps;
        if (!p) return "";
        const i = Number(p.dataIndex ?? 0);
        if (p.value == null) return `${labels[i]}<br/>这 10 分钟没采到样`;
        return `${labels[i]}<br/><b>${Number(p.value).toFixed(1)}%</b><br/>${totals[i] ?? 0} 个采样`;
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: labels,
      ...AXIS,
      splitLine: { show: false },
      axisLabel: { ...AXIS.axisLabel, interval: 5, hideOverlap: true },
    },
    yAxis: {
      type: "value", min: 0, max: 100, ...AXIS,
      axisLabel: { ...AXIS.axisLabel, formatter: (v: number) => `${v}%` },
    },
    series: [{
      type: "line",
      data: avgs,
      connectNulls: false,
      showSymbol: true,
      symbol: "circle",
      symbolSize: 4,
      lineStyle: { width: 2, color: "#38bdf8" },
      itemStyle: { color: "#38bdf8" },
      areaStyle: {
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(56,189,248,.30)" },
          { offset: 1, color: "rgba(56,189,248,0)" },
        ]),
      },
    }],
  };
};
