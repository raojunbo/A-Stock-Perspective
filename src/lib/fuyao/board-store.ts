import { createAdminClient } from "@/lib/supabase/admin";
import { parseLimitUpBoardStyle } from "@/lib/limit-up-style";
import type {
  BoardRecord,
  BoardRegistry,
  BoardStockRecord,
  MarketDailyStat,
  StockDailyPrice,
  TradingDay,
} from "@/lib/types";

/**
 * 板块库持久化（Supabase，仅服务端 service_role 读写）：
 * - board_registry：板块实例（全局共享）
 * - board_stocks：板块跟踪股票池（只增不删）
 * - stock_daily_prices：跟踪股票每日行情（按股票去重；涨停日附连板数/形态/涨停时间/开板次数/封单额）
 * 任何失败只 console.warn，不阻断融合产物生成。
 */

export type RegistryReadResult = { ok: boolean; registry: BoardRegistry };

type BoardRegistryRow = {
  board_key: string;
  name: string;
  start_date: string;
  end_date: string | null;
  grouped_dates: string[] | null;
  created_at: string;
  updated_at: string;
};

type StockDailyPriceRow = {
  thscode: string;
  trade_date: string;
  date_ms: number | null;
  ticker: string | null;
  open_price: number | null;
  high_price: number | null;
  low_price: number | null;
  close_price: number | null;
  prev_price: number | null;
  price_change: number | null;
  price_change_ratio_pct: number | null;
  volume: number | null;
  turnover: number | null;
  adjust: string | null;
  continue_day_cnt: number | null;
  limit_up_style: string | null;
  limit_up_time: string | null;
  open_times: number | null;
  seal_money: number | null;
  max_seal_money: number | null;
};

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
}

function rowToRecord(row: BoardRegistryRow): BoardRecord {
  return {
    boardKey: row.board_key,
    name: row.name,
    startDate: row.start_date,
    endDate: row.end_date,
    groupedDates: Array.isArray(row.grouped_dates) ? row.grouped_dates : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToPrice(row: StockDailyPriceRow): StockDailyPrice {
  const adjust =
    row.adjust === "none" || row.adjust === "backward" ? row.adjust : "forward";
  return {
    thscode: row.thscode,
    tradeDate: row.trade_date,
    dateMs: row.date_ms ?? undefined,
    ticker: row.ticker ?? row.thscode.split(".")[0],
    openPrice: num(row.open_price),
    highPrice: num(row.high_price),
    lowPrice: num(row.low_price),
    closePrice: num(row.close_price),
    prevPrice: num(row.prev_price),
    priceChange: num(row.price_change),
    priceChangeRatioPct: num(row.price_change_ratio_pct),
    volume: num(row.volume),
    turnover: num(row.turnover),
    adjust,
    continueDayCnt: row.continue_day_cnt,
    limitUpStyle: parseLimitUpBoardStyle(row.limit_up_style),
    limitUpTime: row.limit_up_time,
    openTimes: row.open_times,
    sealMoney: row.seal_money === null ? null : num(row.seal_money),
    maxSealMoney: row.max_seal_money === null ? null : num(row.max_seal_money),
  };
}

export async function readBoardRegistry(): Promise<RegistryReadResult> {
  const client = createAdminClient();
  if (!client) {
    return { ok: false, registry: {} };
  }
  try {
    const { data, error } = await client
      .from("board_registry")
      .select(
        "board_key, name, start_date, end_date, grouped_dates, created_at, updated_at"
      );
    if (error) throw error;
    const registry: BoardRegistry = {};
    for (const row of (data ?? []) as BoardRegistryRow[]) {
      const record = rowToRecord(row);
      registry[record.boardKey] = record;
    }
    return { ok: true, registry };
  } catch (error) {
    console.warn(
      "[board-store] 读取 board_registry 失败，本次跳过板块库写回：",
      error instanceof Error ? error.message : error
    );
    return { ok: false, registry: {} };
  }
}

export async function writeBoardRegistry(registry: BoardRegistry): Promise<void> {
  const client = createAdminClient();
  if (!client) return;
  const rows = Object.values(registry).map((record) => ({
    board_key: record.boardKey,
    name: record.name,
    start_date: record.startDate,
    end_date: record.endDate,
    grouped_dates: record.groupedDates,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  }));
  if (rows.length === 0) return;
  try {
    const { error } = await client
      .from("board_registry")
      .upsert(rows, { onConflict: "board_key" });
    if (error) throw error;
  } catch (error) {
    console.warn(
      "[board-store] 写入 board_registry 失败：",
      error instanceof Error ? error.message : error
    );
  }
}

export async function writeBoardStocks(stocks: BoardStockRecord[]): Promise<void> {
  const client = createAdminClient();
  if (!client) return;
  if (stocks.length === 0) return;
  const now = new Date().toISOString();
  try {
    for (let i = 0; i < stocks.length; i += 500) {
      const rows = stocks.slice(i, i + 500).map((stock) => ({
        board_key: stock.boardKey,
        thscode: stock.thscode,
        name: stock.name,
        ticker: stock.ticker,
        joined_date: stock.joinedDate,
        updated_at: now,
      }));
      const { error } = await client
        .from("board_stocks")
        .upsert(rows, { onConflict: "board_key,thscode" });
      if (error) throw error;
    }
  } catch (error) {
    console.warn(
      "[board-store] 写入 board_stocks 失败：",
      error instanceof Error ? error.message : error
    );
  }
}

const PRICE_SELECT =
  "thscode, trade_date, date_ms, ticker, open_price, high_price, low_price, close_price, prev_price, price_change, price_change_ratio_pct, volume, turnover, adjust, continue_day_cnt, limit_up_style, limit_up_time, open_times, seal_money, max_seal_money";
const PAGE_SIZE = 1000;

/** 读取窗口内每日行情：date -> thscode -> StockDailyPrice（分页读取，避免默认 1000 行上限截断） */
export async function readStockPrices(
  days: TradingDay[]
): Promise<Record<string, Record<string, StockDailyPrice>>> {
  const client = createAdminClient();
  if (!client || days.length === 0) return {};
  const result: Record<string, Record<string, StockDailyPrice>> = {};
  for (const day of days) result[day.date] = {};
  try {
    const dates = days.map((day) => day.date);
    const chunks: string[][] = [];
    for (let i = 0; i < dates.length; i += 30) {
      chunks.push(dates.slice(i, i + 30));
    }
    // 日期分块并发读取（块内按页顺序翻页）
    await Promise.all(
      chunks.map(async (chunk) => {
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await client
            .from("stock_daily_prices")
            .select(PRICE_SELECT)
            .in("trade_date", chunk)
            .order("trade_date", { ascending: true })
            .order("thscode", { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw error;
          const rows = (data ?? []) as StockDailyPriceRow[];
          for (const row of rows) {
            const price = rowToPrice(row);
            if (!result[price.tradeDate]) result[price.tradeDate] = {};
            result[price.tradeDate][price.thscode] = price;
          }
          if (rows.length < PAGE_SIZE) break;
        }
      })
    );
    return result;
  } catch (error) {
    console.warn(
      "[board-store] 读取 stock_daily_prices 失败：",
      error instanceof Error ? error.message : error
    );
    return result;
  }
}

export async function writeStockDailyPrices(prices: StockDailyPrice[]): Promise<void> {
  const client = createAdminClient();
  if (!client || prices.length === 0) return;
  const now = new Date().toISOString();
  try {
    for (let i = 0; i < prices.length; i += 500) {
      const rows = prices.slice(i, i + 500).map((price) => ({
        thscode: price.thscode,
        trade_date: price.tradeDate,
        date_ms: price.dateMs ?? null,
        ticker: price.ticker,
        open_price: price.openPrice,
        high_price: price.highPrice,
        low_price: price.lowPrice,
        close_price: price.closePrice,
        prev_price: price.prevPrice,
        price_change: price.priceChange,
        price_change_ratio_pct: price.priceChangeRatioPct,
        volume: price.volume,
        turnover: price.turnover,
        adjust: price.adjust,
        continue_day_cnt: price.continueDayCnt ?? null,
        limit_up_style: price.limitUpStyle ?? null,
        limit_up_time: price.limitUpTime ?? null,
        open_times: price.openTimes ?? null,
        seal_money: price.sealMoney ?? null,
        max_seal_money: price.maxSealMoney ?? null,
        updated_at: now,
      }));
      const { error } = await client
        .from("stock_daily_prices")
        .upsert(rows, { onConflict: "thscode,trade_date" });
      if (error) throw error;
    }
  } catch (error) {
    console.warn(
      "[board-store] 写入 stock_daily_prices 失败：",
      error instanceof Error ? error.message : error
    );
  }
}

/** 已写入全市场情绪统计的交易日 */
export async function readMarketDailyStatDates(): Promise<Set<string>> {
  const client = createAdminClient();
  if (!client) return new Set();
  try {
    const { data, error } = await client
      .from("market_daily_stats")
      .select("trade_date");
    if (error) throw error;
    return new Set(
      ((data ?? []) as { trade_date: string }[]).map((row) => row.trade_date)
    );
  } catch (error) {
    console.warn(
      "[board-store] 读取 market_daily_stats 失败：",
      error instanceof Error ? error.message : error
    );
    return new Set();
  }
}

export async function writeMarketDailyStats(rows: MarketDailyStat[]): Promise<void> {
  const client = createAdminClient();
  if (!client || rows.length === 0) return;
  const now = new Date().toISOString();
  try {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500).map((row) => ({
        trade_date: row.tradeDate,
        limit_up_count: row.limitUpCount,
        limit_down_count: row.limitDownCount,
        limit_break_count: row.limitBreakCount,
        continued_count: row.continuedCount,
        updated_at: now,
      }));
      const { error } = await client
        .from("market_daily_stats")
        .upsert(chunk, { onConflict: "trade_date" });
      if (error) throw error;
    }
  } catch (error) {
    console.warn(
      "[board-store] 写入 market_daily_stats 失败：",
      error instanceof Error ? error.message : error
    );
  }
}
