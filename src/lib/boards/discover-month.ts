import type {
  BoardRegistry,
  BoardStockRecord,
  MarketDailyStat,
  StockDailyPrice,
} from "@/lib/types";

/** 板块发现：按成组月份取回的数据包 */
export type DiscoverMonthData = {
  month: string;
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  marketStatsByDay: Record<string, MarketDailyStat>;
};

const SH_OFFSET_MS = 8 * 3600_000;

/** 上海时区当前月份（YYYY-MM） */
export function currentShanghaiMonth(now = Date.now()): string {
  return new Date(now + SH_OFFSET_MS).toISOString().slice(0, 7);
}

/** 如 2026-12 → 2026年12月 */
export function monthLabel(month: string): string {
  const [year, m] = month.split("-");
  return `${year}年${Number(m)}月`;
}

/** 板块实例的成组月份：取首次成组日（无则回退启动日） */
export function boardGroupedMonth(record: {
  groupedDates: string[];
  startDate: string;
}): string {
  return (record.groupedDates[0] ?? record.startDate).slice(0, 7);
}

/** 可选月份：有行情数据范围内的成组月份 + 当前月，倒序 */
export function listDiscoverMonths(input: {
  registry: BoardRegistry;
  earliestMonth?: string | null;
  currentMonth: string;
}): string[] {
  const months = new Set<string>([input.currentMonth]);
  for (const record of Object.values(input.registry)) {
    const month = boardGroupedMonth(record);
    if (!month) continue;
    if (input.earliestMonth && month < input.earliestMonth) continue;
    months.add(month);
  }
  return [...months].sort((a, b) => b.localeCompare(a));
}

/** 从全量工作台数据中切出指定成组月份（用于首屏当前月，避免额外请求） */
export function sliceDiscoverMonthData(input: {
  month: string;
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  marketStatsByDay?: Record<string, MarketDailyStat>;
}): DiscoverMonthData {
  const registry: BoardRegistry = {};
  for (const [key, record] of Object.entries(input.registry)) {
    if (boardGroupedMonth(record) === input.month) registry[key] = record;
  }
  const boardStocks = input.boardStocks.filter(
    (stock) => stock.boardKey in registry
  );
  const marketStatsByDay: Record<string, MarketDailyStat> = {};
  for (const [date, stat] of Object.entries(input.marketStatsByDay ?? {})) {
    if (date.startsWith(`${input.month}-`)) marketStatsByDay[date] = stat;
  }
  return {
    month: input.month,
    registry,
    boardStocks,
    stockPricesByDay: input.stockPricesByDay,
    marketStatsByDay,
  };
}
