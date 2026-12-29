import { formatBoardLabel } from "@/lib/board-label";
import type {
  BoardMetaSummary,
  StockDailyPrice,
  ThemeStageLabel,
} from "@/lib/types";

export type WatchBoardBrief = {
  tradeDate: string;
  limitUpCount: number;
  maxBoard: number;
  aliveCount: number;
  sealRate: number;
  stage?: ThemeStageLabel;
};

export type WatchOption = {
  thscode: string;
  stockName: string;
  ticker: string;
  boardKey: string;
  boardLabel: string;
  boardBrief: WatchBoardBrief | null;
  initialPrice: number | null;
  initialChangePct: number | null;
};

export type WatchSession = {
  origin: string;
  thscode: string;
  stockAlias: string;
  boardAlias: string;
  pollIntervalMs: number; // 3000
  initialQuote: { price: number; changePct: number } | null;
  boardBrief: WatchBoardBrief | null;
};

export type SavedWatchTarget = {
  thscode: string;
  boardKey: string;
  stockAlias: string;
  boardAlias: string;
};

export type WatchStyle = "todo" | "pet";

export type WatchStyleOption = {
  id: WatchStyle;
  label: string;
  description: string;
  /** 当前是否支持该风格 */
  supported: boolean;
};

export const WATCH_STYLE_STORAGE_KEY = "astp-watch-style-v1";

/** 盯盘助手风格：待办清单已支持；宠物养成暂不支持 */
export const WATCH_STYLE_OPTIONS: WatchStyleOption[] = [
  {
    id: "todo",
    label: "待办清单",
    description:
      "伪装成「今日待办」便签小窗，只显示别名和数字，不含股票名称与行情字样",
    supported: true,
  },
  {
    id: "pet",
    label: "宠物养成",
    description: "把盯盘做成宠物养成互动（暂不支持，敬请期待）",
    supported: false,
  },
];

export function isSupportedWatchStyle(value: unknown): value is WatchStyle {
  return value === "todo";
}

export const WATCH_STORAGE_KEY = "astp-watch-target-v1";
export const WATCH_POLL_INTERVAL_MS = 3_000;
/** 限流/失败后的最大退避间隔 */
export const WATCH_BACKOFF_MAX_MS = 60_000;
export const DEFAULT_STOCK_ALIAS = "事项 A";
export const DEFAULT_BOARD_ALIAS = "子项 1";

/** 由梯队行构建盯盘可选标的（标的 + 所属板块），按板块、股票名排序 */
export function buildWatchOptions(input: {
  rows: { thscode: string; displayName: string; themeName: string }[];
  boardMeta?: Record<string, BoardMetaSummary>;
  latestDate: string;
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
}): WatchOption[] {
  const { rows, boardMeta, latestDate, stockPricesByDay } = input;
  const items = rows.map((row) => {
    const meta = boardMeta?.[row.themeName];
    const price = latestDate
      ? stockPricesByDay?.[latestDate]?.[row.thscode]
      : undefined;
    return {
      thscode: row.thscode,
      stockName: row.displayName,
      ticker: price?.ticker || row.thscode.split(".")[0],
      boardKey: row.themeName,
      boardLabel: formatBoardLabel(meta) || row.themeName,
      boardBrief: meta
        ? {
            tradeDate: latestDate,
            limitUpCount: meta.latestCount,
            maxBoard: meta.latestMaxBoard,
            aliveCount: meta.latestAliveCount,
            sealRate: meta.latestSealRate,
          }
        : null,
      initialPrice: price && price.closePrice > 0 ? price.closePrice : null,
      initialChangePct: price ? price.priceChangeRatioPct : null,
    } satisfies WatchOption;
  });
  return items.sort((a, b) =>
    a.boardLabel === b.boardLabel
      ? a.stockName.localeCompare(b.stockName, "zh-Hans-CN")
      : a.boardLabel.localeCompare(b.boardLabel, "zh-Hans-CN")
  );
}

/** 周期阶段 -> 便签里的中性说法 */
const DISGUISED_STAGE: Record<ThemeStageLabel, string> = {
  启动: "起步",
  发酵: "推进",
  高潮: "冲刺",
  分歧: "调整",
  退潮: "回落",
  冰点: "暂停",
};
export function disguiseStage(stage?: ThemeStageLabel): string | null {
  return stage ? DISGUISED_STAGE[stage] ?? null : null;
}

/** 涨跌幅格式：正数带 +，保留两位小数，例如 +3.21% / -1.05% / 0.00% */
export function formatSignedPct(pct: number): string {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

const SH_OFFSET_MS = 8 * 3600_000;

/** 返回北京时间（UTC+8，无夏令时）的星期（0=周日…6=周六）与当天分钟数 */
function shanghaiClock(now: Date): { weekday: number; minutes: number } {
  const t = new Date(now.getTime() + SH_OFFSET_MS);
  return {
    weekday: t.getUTCDay(),
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

/** 是否 A 股交易时段：周一至周五 [09:15, 11:30) 与 [13:00, 15:00)，按北京时间 */
export function isWatchTradingTime(now: Date): boolean {
  const { weekday, minutes } = shanghaiClock(now);
  if (weekday === 0 || weekday === 6) return false;
  return (
    (minutes >= 9 * 60 + 15 && minutes < 11 * 60 + 30) ||
    (minutes >= 13 * 60 && minutes < 15 * 60)
  );
}

/**
 * 距离下一个交易时段开始（北京时间 9:15 或 13:00）的毫秒数；
 * 若当前就在交易时段内返回 0。用于非交易时段安排下一次请求，避免空轮询。
 */
export function msUntilNextWatchTrading(now: Date): number {
  if (isWatchTradingTime(now)) return 0;
  const SH = SH_OFFSET_MS;
  const shNow = new Date(now.getTime() + SH);
  let best = Infinity;
  for (let offset = 0; offset <= 7; offset += 1) {
    const dayStartUtc = Date.UTC(
      shNow.getUTCFullYear(),
      shNow.getUTCMonth(),
      shNow.getUTCDate() + offset
    );
    const weekday = new Date(dayStartUtc).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const minutes of [9 * 60 + 15, 13 * 60]) {
      const startUtc = dayStartUtc + minutes * 60_000 - SH;
      if (startUtc > now.getTime()) best = Math.min(best, startUtc);
    }
  }
  return Number.isFinite(best) ? Math.max(0, best - now.getTime()) : 60_000;
}

/**
 * 距离下一个交易日开盘（北京时间周一至周五 9:15）的毫秒数，严格晚于当前时间；
 * 今日额度用尽后用它把下一次请求安排到次日开盘。
 */
export function msUntilNextWatchTradingDayStart(now: Date): number {
  const shNow = new Date(now.getTime() + SH_OFFSET_MS);
  for (let offset = 0; offset <= 7; offset += 1) {
    const dayStartUtc = Date.UTC(
      shNow.getUTCFullYear(),
      shNow.getUTCMonth(),
      shNow.getUTCDate() + offset
    );
    const weekday = new Date(dayStartUtc).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const startUtc = dayStartUtc + (9 * 60 + 15) * 60_000 - SH_OFFSET_MS;
    if (startUtc > now.getTime()) return startUtc - now.getTime();
  }
  return 60_000;
}
