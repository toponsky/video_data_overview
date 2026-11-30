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
