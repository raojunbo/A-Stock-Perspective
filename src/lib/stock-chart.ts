import type {
  CandleTooltipLegendsCustomCallback,
  DeepPartial,
  KLineData,
  Styles,
  TooltipLegend,
} from "klinecharts";
import { isLimitUpPct, LIMIT_UP_STYLE_DESCRIPTIONS } from "./limit-up-style";
import type { LimitUpBoardStyle, StockDailyPrice } from "./types";

/** 个股日 K 单根柱：在 KLineChart 标准 KLineData 上附带涨停 / 涨跌幅等扩展字段 */
export type StockChartItem = KLineData & {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  pct: number;
  isLimitUp: boolean;
  continueDayCnt: number | null;
  limitUpTime: string | null;
  sealMoney: number | null;
  limitUpStyle: LimitUpBoardStyle | null;
};

export type LimitUpAnnotation = {
  timestamp: number;
  value: number;
  text: string;
};

/** 成交量 / 金额（股 / 元）→ 万 / 亿可读文本 */
export function formatVolume(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "—";
  }
  if (value >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
  if (value >= 1e4) return `${(value / 1e4).toFixed(1)}万`;
  return `${Math.round(value)}`;
}

/** 当日上涨/下跌配色（A 股红涨绿跌），与蜡烛图保持一致 */
function pctColor(pct: number, dark: boolean): string {
  if (pct > 0) return dark ? "#ef4444" : "#dc2626";
  if (pct < 0) return dark ? "#10b981" : "#059669";
  return dark ? "#a1a1aa" : "#71717a";
}

/**
 * 从全量行情（stockPricesByDay）整理该股日线，按日期升序；
 * 仅保留 OHLC 有效的交易日。
 */
export function buildStockChartBars(
  thscode: string,
  name: string,
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>
): StockChartItem[] {
  const isSt = /ST/i.test(name);
  const bars: StockChartItem[] = [];
  for (const [date, byCode] of Object.entries(stockPricesByDay)) {
    const price = byCode[thscode];
    if (!price) continue;
    if (
      !(price.openPrice > 0) ||
      !(price.highPrice > 0) ||
      !(price.lowPrice > 0) ||
      !(price.closePrice > 0)
    ) {
      continue;
    }
    const pct = price.priceChangeRatioPct;
    const continueDayCnt =
      typeof price.continueDayCnt === "number" ? price.continueDayCnt : null;
    const isLimitUp =
      (continueDayCnt ?? 0) > 0 || isLimitUpPct(pct, thscode, isSt);
    bars.push({
      timestamp: Date.parse(`${date}T00:00:00+08:00`),
      date,
      open: price.openPrice,
      high: price.highPrice,
      low: price.lowPrice,
      close: price.closePrice,
      volume: price.volume,
      turnover: price.turnover,
      pct,
      isLimitUp,
      continueDayCnt,
      limitUpTime: price.limitUpTime ?? null,
      sealMoney: price.sealMoney ?? null,
      limitUpStyle: price.limitUpStyle ?? null,
    });
  }
  bars.sort((a, b) => a.date.localeCompare(b.date));
  return bars;
}

/** 涨停日 K 线上方的标注数据（连板数 / 涨停） */
export function buildLimitUpAnnotations(bars: StockChartItem[]): LimitUpAnnotation[] {
  return bars
    .filter((bar) => bar.isLimitUp)
    .map((bar) => ({
      timestamp: bar.timestamp,
      value: bar.high,
      text:
        bar.continueDayCnt && bar.continueDayCnt > 0
          ? `${bar.continueDayCnt}板`
          : "涨停",
    }));
}

/** 内置蜡烛 tooltip 的图例模板：补充涨跌幅、成交量与涨停信息 */
function createTooltipLegendTemplate(dark: boolean): CandleTooltipLegendsCustomCallback {
  const upColor = dark ? "#ef4444" : "#dc2626";
  return (data) => {
    const item = data.current as StockChartItem | null | undefined;
    if (!item || typeof item.date !== "string") return [];
    const legends: TooltipLegend[] = [
      { title: "时间", value: item.date },
      { title: "开", value: item.open.toFixed(2) },
      { title: "高", value: item.high.toFixed(2) },
      { title: "低", value: item.low.toFixed(2) },
      { title: "收", value: item.close.toFixed(2) },
      {
        title: "涨跌",
        value: {
          text: `${item.pct > 0 ? "+" : ""}${item.pct.toFixed(2)}%`,
          color: pctColor(item.pct, dark),
        },
      },
      { title: "量", value: formatVolume(item.volume) },
    ];
    if (item.isLimitUp) {
      const parts: string[] = [];
      parts.push(item.continueDayCnt && item.continueDayCnt > 0 ? `${item.continueDayCnt}板` : "涨停");
      if (item.limitUpTime) parts.push(`封板 ${item.limitUpTime}`);
      if (typeof item.sealMoney === "number" && item.sealMoney > 0) {
        parts.push(`封单 ${formatVolume(item.sealMoney)}`);
      }
      if (item.limitUpStyle) parts.push(LIMIT_UP_STYLE_DESCRIPTIONS[item.limitUpStyle]);
      legends.push({
        title: "涨停",
        value: { text: parts.join(" · "), color: upColor },
      });
    }
    return legends;
  };
}

/** 明暗两套 KLineChart 样式（红涨绿跌，坐标轴/提示框配色对齐 PowerChart） */
export function buildChartStyles(dark: boolean): DeepPartial<Styles> {
  const upColor = dark ? "#ef4444" : "#dc2626";
  const downColor = dark ? "#10b981" : "#059669";
  const axisColor = dark ? "#a1a1aa" : "#71717a";
  const lineColor = dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.07)";
  const tooltipBg = dark ? "rgba(24,24,27,0.95)" : "rgba(255,255,255,0.97)";
  const tooltipBorder = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)";
  const tooltipText = dark ? "#f4f4f5" : "#18181b";
  const crosshairTextBg = dark ? "#373a40" : "#686D76";
  return {
    grid: {
      horizontal: { color: lineColor },
      vertical: { show: false },
    },
    candle: {
      bar: {
        upColor,
        downColor,
        noChangeColor: axisColor,
        upBorderColor: upColor,
        downBorderColor: downColor,
        noChangeBorderColor: axisColor,
        upWickColor: upColor,
        downWickColor: downColor,
        noChangeWickColor: axisColor,
      },
      priceMark: {
        high: { color: axisColor },
        low: { color: axisColor },
        last: { upColor, downColor, noChangeColor: axisColor },
      },
      tooltip: {
        rect: { color: tooltipBg, borderColor: tooltipBorder },
        title: { color: axisColor },
        legend: { color: tooltipText, template: createTooltipLegendTemplate(dark) },
      },
    },
    indicator: {
      ohlc: { upColor, downColor, noChangeColor: axisColor },
      bars: [
        {
          style: "fill",
          borderStyle: "solid",
          borderSize: 1,
          borderDashedValue: [2, 2],
          upColor,
          downColor,
          noChangeColor: axisColor,
        },
      ],
      tooltip: {
        title: { color: axisColor },
        legend: { color: tooltipText },
      },
    },
    xAxis: {
      axisLine: { color: lineColor },
      tickText: { color: axisColor },
      tickLine: { color: lineColor },
    },
    yAxis: {
      axisLine: { color: lineColor },
      tickText: { color: axisColor },
      tickLine: { color: lineColor },
    },
    separator: { color: dark ? "#27272a" : "#e4e4e7" },
    crosshair: {
      horizontal: {
        line: { color: axisColor },
        text: { borderColor: crosshairTextBg, backgroundColor: crosshairTextBg },
      },
      vertical: {
        line: { color: axisColor },
        text: { borderColor: crosshairTextBg, backgroundColor: crosshairTextBg },
      },
    },
  };
}
