"use client";

import { useEffect, useRef } from "react";
import type { Chart } from "klinecharts";
import {
  buildChartStyles,
  buildLimitUpAnnotations,
  formatVolume,
  type StockChartItem,
} from "@/lib/stock-chart";
import type { Recognition } from "@/lib/types";

const CANDLE_PANE_ID = "candle_pane";
const VOLUME_PANE_ID = "stock_volume_pane";

const RECOGNITION_TAG_CLASS: Record<Recognition, string> = {
  总龙头: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  板块龙: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  卡位龙1: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  卡位龙2: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  卡位龙3: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

function isDarkMode(): boolean {
  return document.documentElement.classList.contains("dark");
}

/** 涨停日连板标注（KLineChart 内置 simpleAnnotation overlay） */
function applyLimitUpAnnotations(chart: Chart, bars: StockChartItem[]) {
  for (const annotation of buildLimitUpAnnotations(bars)) {
    chart.createOverlay({
      name: "simpleAnnotation",
      points: [{ timestamp: annotation.timestamp, value: annotation.value }],
      extendData: annotation.text,
      styles: {
        line: { style: "solid", color: "#d97706" },
        polygon: { style: "fill", color: "#d97706" },
        text: {
          style: "fill",
          color: "#b45309",
          size: 11,
          weight: 600,
          backgroundColor: "transparent",
        },
      },
    });
  }
}

type Props = {
  name: string;
  thscode: string;
  boardName: string;
  boardTag: "临时合并" | "自定义" | null;
  recognition?: Recognition;
  bars: StockChartItem[];
  /** 当前选中项在可见导航列表中的位置（0 起） */
  index: number;
  total: number;
  onClose: () => void;
};

/** 右侧停靠的个股日 K 面板：基于开源 KLineChart 渲染蜡烛图 / 成交量 / MA 指标 */
export function StockChart({
  name,
  thscode,
  boardName,
  boardTag,
  recognition,
  bars,
  index,
  total,
  onClose,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const barsRef = useRef(bars);
  const symbolRef = useRef(thscode);
  const appliedBarsRef = useRef<StockChartItem[] | null>(null);
  const appliedSymbolRef = useRef<string | null>(null);
  const hasData = bars.length > 0;

  // 创建 K 线实例（仅在有数据时；切换股票复用同一实例）
  useEffect(() => {
    const el = containerRef.current;
    if (!hasData || !el) return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    let themeObserver: MutationObserver | null = null;
    let disposeFn: ((target: HTMLElement) => void) | null = null;

    // 动态加载：klinecharts 仅浏览器侧使用，避免服务端渲染阶段访问 window
    void import("klinecharts").then(({ dispose, init }) => {
      if (cancelled) return;
      const chart = init(el, {
        locale: "zh-CN",
        timezone: "Asia/Shanghai",
        styles: buildChartStyles(isDarkMode()),
        formatter: {
          formatBigNumber: (value) => formatVolume(Number(value)),
        },
      });
      if (!chart) return;
      disposeFn = dispose;
      chartRef.current = chart;
      chart.setSymbol({
        ticker: symbolRef.current,
        pricePrecision: 2,
        volumePrecision: 0,
      });
      chart.setPeriod({ span: 1, type: "day" });
      chart.setDataLoader({
        getBars: ({ callback }) => callback(barsRef.current, false),
      });
      chart.createIndicator(
        { name: "MA", calcParams: [5, 10, 20], paneId: CANDLE_PANE_ID },
        true
      );
      chart.createIndicator({ name: "VOL", paneId: VOLUME_PANE_ID }, false);
      chart.setPaneOptions({
        id: VOLUME_PANE_ID,
        height: 76,
        minHeight: 48,
        dragEnabled: false,
      });
      applyLimitUpAnnotations(chart, barsRef.current);
      appliedBarsRef.current = barsRef.current;
      appliedSymbolRef.current = symbolRef.current;
      chart.scrollToRealTime(0);

      resizeObserver = new ResizeObserver(() => chart.resize());
      resizeObserver.observe(el);
      // 明暗主题切换后重设坐标轴、提示框与涨跌配色
      themeObserver = new MutationObserver(() => {
        chart.setStyles(buildChartStyles(isDarkMode()));
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
      });
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      disposeFn?.(el);
      chartRef.current = null;
      appliedBarsRef.current = null;
      appliedSymbolRef.current = null;
    };
  }, [hasData]);

  // 切换股票 / 数据变化：复用实例，重载数据并重建涨停标注
  useEffect(() => {
    barsRef.current = bars;
    symbolRef.current = thscode;
    const chart = chartRef.current;
    if (!chart) return;
    if (appliedBarsRef.current === bars && appliedSymbolRef.current === thscode) {
      return;
    }
    const symbolChanged = appliedSymbolRef.current !== thscode;
    appliedBarsRef.current = bars;
    appliedSymbolRef.current = thscode;
    chart.removeOverlay();
    if (symbolChanged) {
      // setSymbol 内部会触发 resetData，经 dataLoader 载入新股票日线
      chart.setSymbol({ ticker: thscode, pricePrecision: 2, volumePrecision: 0 });
    } else {
      chart.resetData();
    }
    applyLimitUpAnnotations(chart, bars);
    chart.scrollToRealTime(0);
  }, [bars, thscode]);

  const latest = hasData ? bars[bars.length - 1] : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-line px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭图表，返回板块表格"
            title="关闭图表，返回板块表格（Esc）"
            className="flex shrink-0 items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-inkMuted transition-colors hover:border-accent/40 hover:bg-accent/10 hover:text-accent"
          >
            关闭
            <span aria-hidden>✕</span>
          </button>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <span className="truncate text-[15px] font-semibold text-ink" title={name}>
              {name}
            </span>
            {recognition ? (
              <span
                className={`shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${RECOGNITION_TAG_CLASS[recognition]}`}
              >
                {recognition}
              </span>
            ) : null}
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-inkDim">
          <span>{thscode}</span>
          <span aria-hidden>·</span>
          <span className="truncate" title={boardName}>
            {boardName}
          </span>
          {boardTag ? (
            <span
              className={`shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${
                boardTag === "自定义"
                  ? "bg-violet-500/15 text-violet-700 dark:text-violet-300"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              }`}
            >
              {boardTag}
            </span>
          ) : null}
        </div>
        {latest ? (
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12px]">
            <span className="text-inkDim">{latest.date}</span>
            <span className="font-semibold tabular-nums text-ink">
              {latest.close.toFixed(2)}
            </span>
            <span
              className={`font-medium tabular-nums ${
                latest.pct > 0
                  ? "text-red-600 dark:text-red-400"
                  : latest.pct < 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-inkMuted"
              }`}
            >
              {latest.pct > 0 ? "+" : ""}
              {latest.pct.toFixed(2)}%
            </span>
            {latest.isLimitUp ? (
              <span className="rounded bg-[#A62424]/15 px-1 py-0.5 text-[10px] font-medium leading-none text-[#A62424] dark:text-red-300">
                {latest.continueDayCnt && latest.continueDayCnt > 0
                  ? `${latest.continueDayCnt}板`
                  : "涨停"}
              </span>
            ) : null}
            <span className="ml-auto text-[11px] tabular-nums text-inkDim">
              {index + 1}/{total}
            </span>
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1 pt-2">
        {hasData ? (
          <div ref={containerRef} className="h-[340px] w-full" />
        ) : (
          <div className="flex h-[340px] items-center justify-center px-4 text-center text-[13px] text-inkDim">
            该股在行情窗口内暂无日线数据
          </div>
        )}
      </div>

      <div className="border-t border-line px-3 py-2 text-[11px] text-inkDim">
        ↑↓ 切换股票 · Esc 关闭 · 滚轮缩放 / 拖动平移
      </div>
    </div>
  );
}
