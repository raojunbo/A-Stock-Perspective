import { createAdminClient } from "@/lib/supabase/admin";
import { isLimitUpPct } from "@/lib/limit-up-style";
import type { StockDailyPrice } from "@/lib/types";
import { fuyaoGet } from "./client";

/**
 * 历史日线回补（扶摇官方 prices/historical，不复权 adjust=none）：
 * - 手动添加股票：从板块启动日当天或之后第一个涨停日开始补到最新交易日；
 * - 历史行只有 OHLCV/成交额，昨收与涨跌幅按相邻 K 线计算；
 * - 写 stock_daily_prices 只补缺失日期（ignoreDuplicates），不覆盖系统已有涨停派生字段。
 */

type HistoricalBar = {
  date_ms: number;
  open_price?: number | string | null;
  high_price?: number | string | null;
  low_price?: number | string | null;
  close_price?: number | string | null;
  volume?: number | string | null;
  turnover?: number | string | null;
};

type HistoricalResponse = {
  item?: HistoricalBar[];
};

type BatchResponse = {
  item?: { thscode?: string; item?: HistoricalBar[] }[];
};

type TickerSearchItem = {
  thscode?: string;
  ticker?: string;
  name?: string;
};

type TickerSearchResponse = {
  item?: TickerSearchItem[];
};

const SH_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86_400_000;
/** 历史请求向前预热天数（确保能拿到区间首日的昨收） */
const WARMUP_DAYS = 20;
/** 官方历史接口单次最大窗口约 10 年，留足余量 */
const MAX_HISTORY_WINDOW_MS = 9 * 365 * DAY_MS;
const PAGE_SIZE = 1000;

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
}

function isStName(name: string): boolean {
  return /ST/i.test(name);
}

export function shanghaiDateFromMs(ms: number): string {
  return new Date(ms + SH_OFFSET_MS).toISOString().slice(0, 10);
}

function dateToStartMs(date: string): number {
  return Date.parse(`${date}T00:00:00+08:00`);
}

function dateToEndMs(date: string): number {
  return Date.parse(`${date}T23:59:59+08:00`);
}

/** 单只历史日线（升序） */
export async function fetchHistoricalBars(
  thscode: string,
  startMs: number,
  endMs: number
): Promise<HistoricalBar[]> {
  const now = Date.now();
  const clampedStart = Math.max(startMs, now - MAX_HISTORY_WINDOW_MS);
  const data = await fuyaoGet<HistoricalResponse>("/api/a-share/prices/historical", {
    thscode,
    interval: "1d",
    start: clampedStart,
    end: endMs,
    adjust: "none",
  });
  const items = Array.isArray(data.item) ? data.item : [];
  return items
    .filter((bar) => bar && typeof bar.date_ms === "number" && num(bar.close_price) > 0)
    .sort((a, b) => a.date_ms - b.date_ms);
}

/** 批量历史日线（最多 10 只，按 thscode 分组） */
export async function fetchHistoricalBarsBatch(
  thscodes: string[],
  startMs: number,
  endMs: number
): Promise<Record<string, HistoricalBar[]>> {
  const unique = [...new Set(thscodes)].slice(0, 10);
  if (unique.length === 0) return {};
  const now = Date.now();
  const clampedStart = Math.max(startMs, now - MAX_HISTORY_WINDOW_MS);
  const data = await fuyaoGet<BatchResponse>("/api/a-share/prices/historical-batch", {
    thscodes: unique.join(","),
    interval: "1d",
    start: clampedStart,
    end: endMs,
    adjust: "none",
  });
  const result: Record<string, HistoricalBar[]> = {};
  for (const group of data.item ?? []) {
    if (!group?.thscode) continue;
    const bars = (Array.isArray(group.item) ? group.item : [])
      .filter((bar) => bar && typeof bar.date_ms === "number" && num(bar.close_price) > 0)
      .sort((a, b) => a.date_ms - b.date_ms);
    result[group.thscode] = bars;
  }
  return result;
}

/** K 线 → StockDailyPrice（按相邻 K 线计算昨收/涨跌，只保留 >= minDate 的日期） */
export function barsToPrices(input: {
  thscode: string;
  ticker: string;
  bars: HistoricalBar[];
  minDate: string;
}): StockDailyPrice[] {
  const { thscode, ticker, bars, minDate } = input;
  const prices: StockDailyPrice[] = [];
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    const tradeDate = shanghaiDateFromMs(bar.date_ms);
    if (!tradeDate || tradeDate < minDate) continue;
    const close = num(bar.close_price);
    if (close <= 0) continue;
    const prevClose = index > 0 ? num(bars[index - 1].close_price) : 0;
    const prevPrice = prevClose > 0 ? prevClose : close;
    const priceChange = prevClose > 0 ? close - prevClose : 0;
    const ratio = prevClose > 0 ? (priceChange / prevClose) * 100 : 0;
    prices.push({
      thscode,
      tradeDate,
      dateMs: bar.date_ms,
      ticker,
      openPrice: num(bar.open_price),
      highPrice: num(bar.high_price),
      lowPrice: num(bar.low_price),
      closePrice: close,
      prevPrice,
      priceChange,
      priceChangeRatioPct: ratio,
      volume: num(bar.volume),
      turnover: num(bar.turnover),
      adjust: "none",
    });
  }
  return prices;
}

/** 板块启动日当天或之后第一个涨停日；找不到则用板块启动日 */
export function computeHistoryStartDate(input: {
  thscode: string;
  name: string;
  sourceStartDate: string;
  bars: HistoricalBar[];
}): string {
  const { thscode, name, sourceStartDate, bars } = input;
  const isSt = isStName(name);
  for (let index = 1; index < bars.length; index += 1) {
    const bar = bars[index];
    const tradeDate = shanghaiDateFromMs(bar.date_ms);
    if (!tradeDate || tradeDate < sourceStartDate) continue;
    const prevClose = num(bars[index - 1].close_price);
    const close = num(bar.close_price);
    if (prevClose <= 0 || close <= 0) continue;
    const ratio = ((close - prevClose) / prevClose) * 100;
    if (isLimitUpPct(ratio, thscode, isSt)) return tradeDate;
  }
  return sourceStartDate;
}

type PriceInsertRow = {
  thscode: string;
  trade_date: string;
  date_ms: number | null;
  ticker: string;
  open_price: number;
  high_price: number;
  low_price: number;
  close_price: number;
  prev_price: number;
  price_change: number;
  price_change_ratio_pct: number;
  volume: number;
  turnover: number;
  adjust: string;
};

function priceToInsertRow(price: StockDailyPrice): PriceInsertRow {
  return {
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
  };
}

export type BackfillResult = {
  historyStartDate: string;
  joinedDate: string;
  historyBackfilledAt: string;
  barCount: number;
};

/**
 * 回补一只跟踪股票的历史行情，并回写 user_tracked_board_stocks 的历史起点/入池日/补齐时间。
 * 失败返回 null（保留 history_backfilled_at = null 由盘后任务重试）。
 */
export async function backfillTrackedStockHistory(input: {
  trackedBoardId: string;
  thscode: string;
  name: string;
  ticker?: string;
  sourceStartDate: string;
  latestDate?: string;
  /** true = 仅补缺失行情（用于恢复股票/恢复跟踪缺口），不改 joined_date / history_* */
  preserveJoinedDate?: boolean;
}): Promise<BackfillResult | null> {
  const client = createAdminClient();
  if (!client) return null;
  const sourceStartDate =
    input.sourceStartDate || shanghaiDateFromMs(Date.now());
  const endDate = input.latestDate || shanghaiDateFromMs(Date.now());
  const ticker = input.ticker?.trim() || input.thscode.split(".")[0];
  try {
    const startMs = dateToStartMs(sourceStartDate) - WARMUP_DAYS * DAY_MS;
    const endMs = dateToEndMs(endDate);
    const bars = await fetchHistoricalBars(input.thscode, startMs, endMs);
    if (bars.length === 0) return null;

    const historyStartDate = input.preserveJoinedDate
      ? sourceStartDate
      : computeHistoryStartDate({
          thscode: input.thscode,
          name: input.name,
          sourceStartDate,
          bars,
        });
    const prices = barsToPrices({
      thscode: input.thscode,
      ticker,
      bars,
      minDate: historyStartDate,
    }).filter((price) => price.tradeDate <= endDate);
    if (prices.length === 0) return null;

    const rows = prices.map(priceToInsertRow);
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const { error } = await client
        .from("stock_daily_prices")
        .upsert(chunk, { onConflict: "thscode,trade_date", ignoreDuplicates: true });
      if (error) throw error;
    }

    const backfilledAt = new Date().toISOString();
    if (!input.preserveJoinedDate) {
      const { error: updateError } = await client
        .from("user_tracked_board_stocks")
        .update({
          history_start_date: historyStartDate,
          joined_date: historyStartDate,
          history_backfilled_at: backfilledAt,
          updated_at: backfilledAt,
        })
        .eq("tracked_board_id", input.trackedBoardId)
        .eq("thscode", input.thscode);
      if (updateError) throw updateError;
    }

    return {
      historyStartDate,
      joinedDate: historyStartDate,
      historyBackfilledAt: backfilledAt,
      barCount: prices.length,
    };
  } catch (error) {
    console.warn(
      `[historical-prices] 回补 ${input.thscode} 历史行情失败：`,
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

type BoardStockBackfillRow = {
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
};

/**
 * 批量补齐一个跟踪板块当前 active 股票的历史缺口（跟踪时 / 恢复跟踪时）：
 * 用官方 historical-batch 按 10 只分组，从各自 joined_date 补到最新交易日，只写缺失日期。
 */
export async function backfillBoardStocksHistory(input: {
  trackedBoardId: string;
  latestDate?: string;
}): Promise<number> {
  const client = createAdminClient();
  if (!client) return 0;
  try {
    const stocks: BoardStockBackfillRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from("user_tracked_board_stocks")
        .select("thscode, name, ticker, joined_date")
        .eq("tracked_board_id", input.trackedBoardId)
        .eq("status", "active")
        .order("thscode", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as BoardStockBackfillRow[];
      stocks.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }
    if (stocks.length === 0) return 0;

    let endDate = input.latestDate;
    if (!endDate) {
      const { data, error } = await client
        .from("stock_daily_prices")
        .select("trade_date")
        .order("trade_date", { ascending: false })
        .limit(1);
      if (error) throw error;
      endDate =
        ((data ?? [])[0] as { trade_date?: string } | undefined)?.trade_date ||
        shanghaiDateFromMs(Date.now());
    }

    let written = 0;
    for (let i = 0; i < stocks.length; i += 10) {
      const chunk = stocks.slice(i, i + 10);
      const minDate = chunk.reduce(
        (min, stock) =>
          stock.joined_date && stock.joined_date < min ? stock.joined_date : min,
        chunk[0].joined_date
      );
      const startMs = dateToStartMs(minDate) - WARMUP_DAYS * DAY_MS;
      const endMs = dateToEndMs(endDate);
      const grouped = await fetchHistoricalBarsBatch(
        chunk.map((stock) => stock.thscode),
        startMs,
        endMs
      );
      for (const stock of chunk) {
        const bars = grouped[stock.thscode];
        if (!bars || bars.length === 0) continue;
        const minStockDate = stock.joined_date || minDate;
        const ticker = stock.ticker?.trim() || stock.thscode.split(".")[0];
        const prices = barsToPrices({
          thscode: stock.thscode,
          ticker,
          bars,
          minDate: minStockDate,
        }).filter((price) => price.tradeDate <= endDate);
        if (prices.length === 0) continue;
        const rows = prices.map(priceToInsertRow);
        for (let j = 0; j < rows.length; j += 500) {
          const { error } = await client
            .from("stock_daily_prices")
            .upsert(rows.slice(j, j + 500), {
              onConflict: "thscode,trade_date",
              ignoreDuplicates: true,
            });
          if (error) throw error;
        }
        written += prices.length;
      }
    }
    return written;
  } catch (error) {
    console.warn(
      "[historical-prices] 批量回补跟踪板块历史行情失败：",
      error instanceof Error ? error.message : error
    );
    return 0;
  }
}

/** 手动输入代码时的名称解析：先看最近是否有行情，有则查 ticker 名称，查不到行情记「未知」 */
export async function resolveStockName(
  thscode: string
): Promise<{ name: string; ticker: string; hasRecentQuote: boolean }> {
  const ticker = thscode.split(".")[0];
  const endMs = Date.now();
  const startMs = endMs - 90 * DAY_MS;
  const bars = await fetchHistoricalBars(thscode, startMs, endMs);
  if (bars.length === 0) {
    return { name: "未知", ticker, hasRecentQuote: false };
  }
  try {
    const data = await fuyaoGet<TickerSearchResponse>("/api/meta/tickers/search", {
      q: ticker,
      limit: 1,
    });
    const items = data.item ?? [];
    const hit =
      items.find((item) => item.thscode?.toUpperCase() === thscode.toUpperCase()) ??
      items[0];
    const name = hit?.name?.trim() || ticker;
    return { name, ticker, hasRecentQuote: true };
  } catch {
    return { name: ticker, ticker, hasRecentQuote: true };
  }
}

type PendingManualRow = {
  tracked_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
};

type ActiveTrackedBoardRow = {
  id: string;
  source_start_date: string;
};

/** 盘后任务：重试待回补历史行情的手动股票（source=manual / status=active / history_backfilled_at is null） */
export async function backfillPendingManualStocks(): Promise<void> {
  const client = createAdminClient();
  if (!client) return;
  try {
    const { data: boardData, error: boardError } = await client
      .from("user_tracked_boards")
      .select("id, source_start_date")
      .eq("status", "active");
    if (boardError) throw boardError;
    const boards = (boardData ?? []) as ActiveTrackedBoardRow[];
    if (boards.length === 0) return;
    const boardById = new Map(boards.map((board) => [board.id, board]));
    const boardIds = boards.map((board) => board.id);

    const pending: PendingManualRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from("user_tracked_board_stocks")
        .select("tracked_board_id, thscode, name, ticker")
        .in("tracked_board_id", boardIds)
        .eq("source", "manual")
        .eq("status", "active")
        .is("history_backfilled_at", null)
        .order("tracked_board_id", { ascending: true })
        .order("thscode", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as PendingManualRow[];
      pending.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }

    for (const row of pending) {
      const board = boardById.get(row.tracked_board_id);
      if (!board) continue;
      await backfillTrackedStockHistory({
        trackedBoardId: row.tracked_board_id,
        thscode: row.thscode,
        name: row.name,
        ticker: row.ticker ?? undefined,
        sourceStartDate: board.source_start_date,
      });
    }
  } catch (error) {
    console.warn(
      "[historical-prices] 重试待回补手动股票失败：",
      error instanceof Error ? error.message : error
    );
  }
}
