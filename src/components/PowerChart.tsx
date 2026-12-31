"use client";

import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts/core";
import type { EChartsCoreOption } from "echarts/core";
import { LineChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { PowerChartData } from "@/lib/power-chart";

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const PALETTE = [
  "#dc2626",
  "#d97706",
  "#2563eb",
  "#7c3aed",
  "#059669",
  "#0891b2",
  "#db2777",
  "#65a30d",
];

function isDarkMode(): boolean {
  return document.documentElement.classList.contains("dark");
}

function areaColor(color: string): echarts.graphic.LinearGradient {
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: `${color}3d` },
    { offset: 1, color: `${color}00` },
  ]);
}

function formatMonthDay(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${m}-${d}`;
}

function buildOption(
  data: PowerChartData,
  dark: boolean,
  hiddenKeys: ReadonlySet<string>
): EChartsCoreOption {
  const { days, lines } = data;
  const axisColor = dark ? "#a1a1aa" : "#71717a";
  const splitColor = dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.07)";

  return {
    backgroundColor: "transparent",
    animationDuration: 500,
    animationEasing: "cubicOut",
    color: PALETTE,
    textStyle: { fontSize: 10 },
    grid: { left: 52, right: 20, top: 24, bottom: 26 },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: dark ? "rgba(24,24,27,0.95)" : "rgba(255,255,255,0.97)",
      borderColor: dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)",
      borderWidth: 1,
      padding: [6, 10],
      textStyle: { color: dark ? "#f4f4f5" : "#18181b", fontSize: 11 },
      axisPointer: {
        type: "line",
        lineStyle: { color: axisColor, opacity: 0.5, type: "dashed" },
      },
      valueFormatter: (value: unknown) =>
        typeof value === "number" ? `${value > 0 ? "+" : ""}${value.toFixed(1)}%` : "—",
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: days.map((day) => formatMonthDay(day.date)),
      axisLine: { lineStyle: { color: splitColor } },
      axisTick: { show: false },
      axisLabel: { color: axisColor, hideOverlap: true, margin: 10 },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: "累计涨幅",
      nameTextStyle: { color: axisColor, fontSize: 10, align: "left" },
      nameGap: 12,
      splitNumber: 4,
      axisLabel: {
        color: axisColor,
        formatter: (value: number) =>
          `${value > 0 ? "+" : ""}${value.toFixed(0)}%`,
      },
      splitLine: { lineStyle: { color: splitColor } },
    },
    series: lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => !hiddenKeys.has(line.key))
      .map(({ line, index }) => {
        // 颜色按原始下标取，隐藏某条曲线后其余曲线与图例颜色保持不变
        const color = PALETTE[index % PALETTE.length];
        const valueByDate = new Map(
          line.points.map((point) => [point.date, point.value] as const)
        );
        return {
          name: `${line.label} · ${line.name}`,
          type: "line" as const,
          smooth: 0.3,
          showSymbol: false,
          symbol: "circle",
          symbolSize: 6,
          lineStyle: { width: 2, color },
          itemStyle: { color },
          areaStyle: { color: areaColor(color), opacity: 1 },
          emphasis: { focus: "series" as const, lineStyle: { width: 3 } },
          data: days.map((day) => valueByDate.get(day.date) ?? null),
        };
      }),
  };
}

type Props = {
  data: PowerChartData;
  title: string;
  /** 面板是否处于展开状态（收起时不重复初始化图表） */
  active?: boolean;
  hint?: string;
};

export function PowerChart({ data, title, active = true, hint }: Props) {
  const { days, lines } = data;
  const chartElRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  /** 当前会话内被点击隐藏的曲线（不持久化，刷新后恢复全部显示） */
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());

  const toggleLine = (key: string) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  useEffect(() => {
    if (!active || lines.length === 0) return;
    const el = chartElRef.current;
    if (!el) return;

    const chart = instanceRef.current ?? echarts.init(el);
    instanceRef.current = chart;

    const apply = () =>
      chart.setOption(buildOption(data, isDarkMode(), hiddenKeys), true);
    apply();

    const resizeObserver = new ResizeObserver(() => chart.resize());
    resizeObserver.observe(el);
    // 明暗主题切换后重绘坐标轴与提示框颜色
    const themeObserver = new MutationObserver(apply);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, [active, data, lines.length, hiddenKeys]);

  useEffect(
    () => () => {
      instanceRef.current?.dispose();
      instanceRef.current = null;
    },
    []
  );

  return (
    <div className="border-b border-line bg-surface/30 px-4 pb-3 pt-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <p className="text-[13px] font-medium text-ink">{title}</p>
        <p className="text-[11px] text-inkDim">
          {hint ??
            "每组取一只龙头，按可见周期逐日涨跌幅累乘；悬停查看当日累计涨幅"}
        </p>
      </div>

      {lines.length === 0 ? (
        <div className="flex h-[280px] items-center justify-center text-[13px] text-inkDim">
          当前周期内暂无可绘制的龙头数据
        </div>
      ) : (
        <>
          <div className="relative">
            <div ref={chartElRef} className="h-[280px] w-full" />
            {lines.every((line) => hiddenKeys.has(line.key)) ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-inkDim">
                已隐藏全部板块曲线，点击下方图例可恢复显示
              </div>
            ) : null}
          </div>

          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-inkMuted">
            {lines.map((line, index) => {
              const color = PALETTE[index % PALETTE.length];
              const hidden = hiddenKeys.has(line.key);
              return (
                <button
                  key={line.key}
                  type="button"
                  onClick={() => toggleLine(line.key)}
                  aria-pressed={!hidden}
                  title={hidden ? "点击恢复该板块曲线" : "点击隐藏该板块曲线"}
                  className={`flex cursor-pointer items-center gap-1 text-left transition-opacity hover:opacity-100 ${
                    hidden ? "opacity-40" : ""
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      background: hidden ? "transparent" : color,
                      boxShadow: hidden ? `inset 0 0 0 1.5px ${color}` : undefined,
                    }}
                  />
                  <span className={`text-ink ${hidden ? "line-through" : ""}`}>
                    {line.label}
                  </span>
                  <span>{line.name}</span>
                  <span
                    className={
                      line.finalPct >= 0
                        ? "text-red-600 dark:text-red-400"
                        : "text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {line.finalPct > 0 ? "+" : ""}
                    {line.finalPct.toFixed(1)}%
                  </span>
                </button>
              );
            })}
            <span className="text-inkDim">
              共 {days.length} 个交易日
            </span>
          </div>
        </>
      )}
    </div>
  );
}
