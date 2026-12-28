import type { ThemeStageLabel } from "@/lib/types";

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

export const WATCH_STORAGE_KEY = "astp-watch-target-v1";
export const WATCH_POLL_INTERVAL_MS = 3_000;
/** 限流/失败后的最大退避间隔 */
export const WATCH_BACKOFF_MAX_MS = 60_000;
export const DEFAULT_STOCK_ALIAS = "事项 A";
export const DEFAULT_BOARD_ALIAS = "项目 1";

/** 周期阶段 -> 便签里的中性说法 */
const DISGUISED_STAGE: Record<ThemeStageLabel, string> = {
  启动: "起步",
  发酵: "推进",
  加速: "冲刺",
  高位分歧1: "调整 1",
  高位分歧2: "调整 2",
  高位分歧3: "调整 3",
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
