import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isDevAuthBypassEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";
import { boardRowId } from "@/lib/board-label";
import { parseLimitUpBoardStyle } from "@/lib/limit-up-style";
import type { DiscoverMonthData } from "@/lib/boards/discover-month";
import {
  THEME_STAGES,
  normalizeRecognition,
  type BoardRecord,
  type BoardRegistry,
  type BoardStockRecord,
  type MarketDailyStat,
  type Recognition,
  type StockDailyPrice,
  type ThemeStageLabel,
  type TrackedBoard,
  type TrackedBoardStock,
} from "@/lib/types";

/**
 * 工作台板块页面读取（Server Component 专用）：
 * - 全局事实层 board_registry / board_stocks / stock_daily_prices 共用；
 * - 板块发现只额外读当前用户已跟踪的 source_board_key 映射；
 * - 我的跟踪读取用户跟踪板块、跟踪股票与个人标注；
 * - 任何查询失败只 console.warn，返回空数据，不阻断页面。
 */

export type GlobalBoardData = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  /** 全市场每日情绪统计：trade_date -> 统计 */
  marketStatsByDay: Record<string, MarketDailyStat>;
  /** 当前登录用户 id；DEV_SKIP_AUTH / 未登录时为 null */
  userId: string | null;
  latestTradeDate: string | null;
  earliestTradeDate: string | null;
};

export type TrackedBoardsPageData = GlobalBoardData & {
  trackedBoards: TrackedBoard[];
  trackedStocks: TrackedBoardStock[];
  /** 个人手动辨识度标记：`${trackedBoardId}|${thscode}` -> 标记 */
  initialMarks: Record<string, Recognition>;
  /** 个人股票自定义顺序：trackedBoardId -> thscode 数组 */
  initialStockOrder: Record<string, string[]>;
  /** 个人左侧板块自定义顺序：板块/分组 key 数组（按顺序） */
  initialBoardOrder: string[];
  /** 个人板块周期阶段：trackedBoardId -> 交易日 -> 阶段 */
  initialStages: Record<string, Record<string, ThemeStageLabel>>;
};

/** 板块组（发现/跟踪/盯盘）共用的一份工作台数据 */
export type BoardsWorkspaceData = TrackedBoardsPageData & {
  /** 当前用户已加入过跟踪的 source_board_key（含已结束跟踪，供「已跟踪」状态） */
  trackedSourceBoardKeys: string[];
  /** source_board_key -> 跟踪板块 id（已跟踪点击跳转用） */
  trackedBoardIdBySource: Record<string, string>;
};

type BoardRegistryRow = {
  board_key: string;
  name: string;
  start_date: string;
  end_date: string | null;
  grouped_dates: string[] | null;
  created_at: string;
  updated_at: string;
};

type BoardStockRow = {
  board_key: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
  created_at: string | null;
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

type MarketDailyStatRow = {
  trade_date: string;
  limit_up_count: number | null;
  limit_down_count: number | null;
  limit_break_count: number | null;
  continued_count: number | null;
};

type TrackedBoardRow = {
  id: string;
  source_board_key: string;
  source_name: string;
  source_start_date: string;
  source_grouped_date: string;
  source_end_date: string | null;
  name: string;
  status: string;
  ended_at: string | null;
  end_reason: string | null;
  pinned_at: string | null;
  is_mainline: boolean;
  created_at: string;
  updated_at: string;
};

type TrackedBoardStockRow = {
  tracked_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
  source: string;
  status: string;
  removed_at: string | null;
  history_start_date: string | null;
  history_backfilled_at: string | null;
};

type TrackedMarkRow = {
  tracked_board_id: string;
  thscode: string;
  mark: string;
};

type TrackedStageRow = {
  tracked_board_id: string;
  trade_date: string;
  stage: string;
};

type TrackedStockOrderRow = {
  tracked_board_id: string;
  thscode: string;
  sort_index: number;
};

type TrackedBoardOrderRow = {
  board_key: string;
  sort_index: number;
};

type TrackedSourceRow = {
  id: string;
  source_board_key: string;
};

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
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

const PAGE_SIZE = 1000;
/** 行情取数窗口：覆盖 66 个交易日展示窗口，并额外预热连板数/活口 */
const PRICE_WINDOW_DAYS = 120;
/** 板块发现按月取数时，月初前额外预热的自然日数（连板/板块日度统计预热） */
const DISCOVER_MONTH_WARMUP_DAYS = 45;

const REGISTRY_COLUMNS =
  "board_key, name, start_date, end_date, grouped_dates, created_at, updated_at";
const BOARD_STOCK_COLUMNS = "board_key, thscode, name, ticker, joined_date, created_at";
const PRICE_COLUMNS =
  "thscode, trade_date, date_ms, ticker, open_price, high_price, low_price, close_price, prev_price, price_change, price_change_ratio_pct, volume, turnover, adjust, continue_day_cnt, limit_up_style, limit_up_time, open_times, seal_money, max_seal_money";

function shiftDate(date: string, offsetDays: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + offsetDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function nextMonthOf(month: string): string {
  const [year, m] = month.split("-").map(Number);
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
}

type ReadClient = SupabaseClient;

/**
 * 分页读取全量结果（Supabase/PostgREST 单次最多返回 1000 行）。
 * 首页带 count，剩余页并发拉取，避免行情等大表串行等待。
 */
async function safeQuery<T>(
  label: string,
  fn: (
    from: number,
    to: number,
    withCount: boolean
  ) => PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>
): Promise<T[]> {
  try {
    const first = await fn(0, PAGE_SIZE - 1, true);
    if (first.error) throw first.error;
    const rows: T[] = [...(first.data ?? [])];
    const total = first.count ?? rows.length;
    const pageCount = Math.ceil(total / PAGE_SIZE);
    if (pageCount <= 1) return rows;
    const rest = await Promise.all(
      Array.from({ length: pageCount - 1 }, (_, index) => {
        const from = (index + 1) * PAGE_SIZE;
        return Promise.resolve(fn(from, from + PAGE_SIZE - 1, false)).then((res) => {
          if (res.error) throw res.error;
          return res.data ?? [];
        });
      })
    );
    for (const page of rest) rows.push(...page);
    return rows;
  } catch (error) {
    console.warn(
      `[boards/queries] 查询 ${label} 失败：`,
      error instanceof Error ? error.message : error
    );
    return [];
  }
}

async function fetchLatestTradeDate(
  supabase: ReadClient
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("stock_daily_prices")
      .select("trade_date")
      .order("trade_date", { ascending: false })
      .limit(1);
    if (error) throw error;
    const row = (data ?? [])[0] as { trade_date?: string } | undefined;
    return row?.trade_date ?? null;
  } catch (error) {
    console.warn(
      "[boards/queries] 查询最新交易日失败：",
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

async function fetchEarliestTradeDate(
  supabase: ReadClient
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("stock_daily_prices")
      .select("trade_date")
      .order("trade_date", { ascending: true })
      .limit(1);
    if (error) throw error;
    const row = (data ?? [])[0] as { trade_date?: string } | undefined;
    return row?.trade_date ?? null;
  } catch (error) {
    console.warn(
      "[boards/queries] 查询最早交易日失败：",
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

async function getReadContext(): Promise<{
  supabase: ReadClient;
  userIdPromise: Promise<string | null>;
} | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    // 本地跳过鉴权（DEV_SKIP_AUTH）时没有登录会话，RLS 只对 authenticated 放行，
    // 因此开发环境改用 service_role 读取，保证页面能看到真实数据；生产环境不会走到这里。
    const devClient = isDevAuthBypassEnabled() ? createAdminClient() : null;
    const supabase = (devClient ?? (await createClient())) as ReadClient;
    const userIdPromise: Promise<string | null> = isDevAuthBypassEnabled()
      ? Promise.resolve(null)
      : supabase.auth
          .getUser()
          .then(({ data }) => data.user?.id ?? null)
          .catch(() => null);
    return { supabase, userIdPromise };
  } catch (error) {
    console.warn(
      "[boards/queries] 创建 Supabase 服务端客户端失败：",
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

const EMPTY_GLOBAL: GlobalBoardData = {
  registry: {},
  boardStocks: [],
  stockPricesByDay: {},
  marketStatsByDay: {},
  userId: null,
  latestTradeDate: null,
  earliestTradeDate: null,
};

function fetchRegistryRows(supabase: ReadClient): Promise<BoardRegistryRow[]> {
  return safeQuery<BoardRegistryRow>("board_registry", (from, to, withCount) =>
    supabase
      .from("board_registry")
      .select(REGISTRY_COLUMNS, withCount ? { count: "exact" } : undefined)
      .order("board_key", { ascending: true })
      .range(from, to)
      .then((res) => ({
        data: res.data as BoardRegistryRow[] | null,
        error: res.error,
        count: res.count,
      }))
  );
}

function fetchAllBoardStocks(supabase: ReadClient): Promise<BoardStockRow[]> {
  return safeQuery<BoardStockRow>("board_stocks", (from, to, withCount) =>
    supabase
      .from("board_stocks")
      .select(BOARD_STOCK_COLUMNS, withCount ? { count: "exact" } : undefined)
      .order("board_key", { ascending: true })
      .order("thscode", { ascending: true })
      .range(from, to)
      .then((res) => ({
        data: res.data as BoardStockRow[] | null,
        error: res.error,
        count: res.count,
      }))
  );
}

/** 按板块实例读取成员（板块 key 较多时分块 in 查询） */
async function fetchBoardStocksByKeys(
  supabase: ReadClient,
  boardKeys: string[]
): Promise<BoardStockRow[]> {
  if (boardKeys.length === 0) return [];
  const CHUNK_SIZE = 25;
  const chunks: string[][] = [];
  for (let i = 0; i < boardKeys.length; i += CHUNK_SIZE) {
    chunks.push(boardKeys.slice(i, i + CHUNK_SIZE));
  }
  const pages = await Promise.all(
    chunks.map((chunk) =>
      safeQuery<BoardStockRow>("board_stocks(in)", (from, to, withCount) =>
        supabase
          .from("board_stocks")
          .select(BOARD_STOCK_COLUMNS, withCount ? { count: "exact" } : undefined)
          .in("board_key", chunk)
          .order("board_key", { ascending: true })
          .order("thscode", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as BoardStockRow[] | null,
            error: res.error,
            count: res.count,
          }))
      )
    )
  );
  return pages.flat();
}

function fetchPriceRowsInRange(
  supabase: ReadClient,
  startDate: string,
  endDate: string
): Promise<StockDailyPriceRow[]> {
  return safeQuery<StockDailyPriceRow>(
    "stock_daily_prices",
    (from, to, withCount) =>
      supabase
        .from("stock_daily_prices")
        .select(PRICE_COLUMNS, withCount ? { count: "exact" } : undefined)
        .gte("trade_date", startDate)
        .lte("trade_date", endDate)
        .order("trade_date", { ascending: true })
        .order("thscode", { ascending: true })
        .range(from, to)
        .then((res) => ({
          data: res.data as StockDailyPriceRow[] | null,
          error: res.error,
          count: res.count,
        }))
  );
}

function fetchMarketDailyStatRows(
  supabase: ReadClient,
  startDate: string,
  endDate: string
): Promise<MarketDailyStatRow[]> {
  return safeQuery<MarketDailyStatRow>(
    "market_daily_stats",
    (from, to, withCount) =>
      supabase
        .from("market_daily_stats")
        .select(
          "trade_date, limit_up_count, limit_down_count, limit_break_count, continued_count",
          withCount ? { count: "exact" } : undefined
        )
        .gte("trade_date", startDate)
        .lte("trade_date", endDate)
        .order("trade_date", { ascending: true })
        .range(from, to)
        .then((res) => ({
          data: res.data as MarketDailyStatRow[] | null,
          error: res.error,
          count: res.count,
        }))
  );
}

function buildMarketStatsByDay(
  rows: MarketDailyStatRow[]
): Record<string, MarketDailyStat> {
  const result: Record<string, MarketDailyStat> = {};
  for (const row of rows) {
    result[row.trade_date] = {
      tradeDate: row.trade_date,
      limitUpCount: row.limit_up_count ?? 0,
      limitDownCount: row.limit_down_count ?? 0,
      limitBreakCount: row.limit_break_count ?? 0,
      continuedCount: row.continued_count ?? 0,
    };
  }
  return result;
}

function rowToBoardRecord(row: BoardRegistryRow): BoardRecord {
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

function rowToBoardStock(row: BoardStockRow): BoardStockRecord {
  return {
    boardKey: row.board_key,
    thscode: row.thscode,
    name: row.name,
    ticker: row.ticker ?? row.thscode.split(".")[0],
    joinedDate: row.joined_date,
    createdAt: row.created_at ?? undefined,
  };
}

function buildPricesByDay(
  rows: StockDailyPriceRow[]
): Record<string, Record<string, StockDailyPrice>> {
  const stockPricesByDay: Record<string, Record<string, StockDailyPrice>> = {};
  for (const row of rows) {
    const price = rowToPrice(row);
    if (!stockPricesByDay[price.tradeDate]) stockPricesByDay[price.tradeDate] = {};
    stockPricesByDay[price.tradeDate][price.thscode] = price;
  }
  return stockPricesByDay;
}

export const loadGlobalBoardData = cache(async (): Promise<GlobalBoardData> => {
  const ctx = await getReadContext();
  if (!ctx) return EMPTY_GLOBAL;
  const { supabase, userIdPromise } = ctx;

  const [latestTradeDate, earliestTradeDate] = await Promise.all([
    fetchLatestTradeDate(supabase),
    fetchEarliestTradeDate(supabase),
  ]);

  const [registryRows, stockRows, priceRows, marketStatRows, userId] = await Promise.all([
    fetchRegistryRows(supabase),
    fetchAllBoardStocks(supabase),
    latestTradeDate
      ? fetchPriceRowsInRange(
          supabase,
          shiftDate(latestTradeDate, -PRICE_WINDOW_DAYS),
          latestTradeDate
        )
      : Promise.resolve<StockDailyPriceRow[]>([]),
    latestTradeDate
      ? fetchMarketDailyStatRows(
          supabase,
          shiftDate(latestTradeDate, -PRICE_WINDOW_DAYS),
          latestTradeDate
        )
      : Promise.resolve<MarketDailyStatRow[]>([]),
    userIdPromise,
  ]);

  const registry: BoardRegistry = {};
  for (const row of registryRows) {
    const record = rowToBoardRecord(row);
    registry[record.boardKey] = record;
  }

  return {
    registry,
    boardStocks: stockRows.map(rowToBoardStock),
    stockPricesByDay: buildPricesByDay(priceRows),
    marketStatsByDay: buildMarketStatsByDay(marketStatRows),
    userId,
    latestTradeDate,
    earliestTradeDate,
  };
});

/**
 * 板块发现：按成组月份读取数据（只取该月成组的板块实例、成员与窗口内行情）。
 * 行情窗口为「月初前预热 45 天 ~ 月末」，历史月份不会带上之后的行情。
 */
export async function loadDiscoverMonthData(
  month: string
): Promise<DiscoverMonthData> {
  const empty: DiscoverMonthData = {
    month,
    registry: {},
    boardStocks: [],
    stockPricesByDay: {},
    marketStatsByDay: {},
  };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return empty;
  const ctx = await getReadContext();
  if (!ctx) return empty;
  const { supabase } = ctx;

  const monthStart = `${month}-01`;
  const monthEnd = shiftDate(`${nextMonthOf(month)}-01`, -1);
  const warmupStart = shiftDate(monthStart, -DISCOVER_MONTH_WARMUP_DAYS);

  const registryRows = await fetchRegistryRows(supabase);
  const registry: BoardRegistry = {};
  for (const row of registryRows) {
    const groupedDate = row.grouped_dates?.[0] ?? row.start_date;
    if (!groupedDate || !groupedDate.startsWith(month)) continue;
    const record = rowToBoardRecord(row);
    registry[record.boardKey] = record;
  }

  const [stockRows, priceRows, marketStatRows] = await Promise.all([
    fetchBoardStocksByKeys(supabase, Object.keys(registry)),
    fetchPriceRowsInRange(supabase, warmupStart, monthEnd),
    fetchMarketDailyStatRows(supabase, monthStart, monthEnd),
  ]);

  return {
    month,
    registry,
    boardStocks: stockRows.map(rowToBoardStock),
    stockPricesByDay: buildPricesByDay(priceRows),
    marketStatsByDay: buildMarketStatsByDay(marketStatRows),
  };
}

/** 当前用户 source_board_key -> 跟踪板块 id 映射（发现页「已跟踪」状态与跳转用） */
const loadTrackedSourceMap = cache(
  async (): Promise<{
    trackedSourceBoardKeys: string[];
    trackedBoardIdBySource: Record<string, string>;
  }> => {
    const global = await loadGlobalBoardData();
    const ctx = await getReadContext();
    if (!ctx || !global.userId) {
      return { trackedSourceBoardKeys: [], trackedBoardIdBySource: {} };
    }
    const { supabase } = ctx;
    const rows = await safeQuery<TrackedSourceRow>(
      "user_tracked_boards(source)",
      (from, to, withCount) =>
        supabase
          .from("user_tracked_boards")
          .select("id, source_board_key", withCount ? { count: "exact" } : undefined)
          .eq("user_id", global.userId)
          .order("created_at", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as TrackedSourceRow[] | null,
            error: res.error,
            count: res.count,
          }))
    );
    const trackedBoardIdBySource: Record<string, string> = {};
    for (const row of rows) {
      trackedBoardIdBySource[row.source_board_key] = row.id;
    }
    return {
      trackedSourceBoardKeys: Object.keys(trackedBoardIdBySource),
      trackedBoardIdBySource,
    };
  }
);

export const loadTrackedBoardsPageData = cache(
  async (): Promise<TrackedBoardsPageData> => {
    const global = await loadGlobalBoardData();
    const empty: TrackedBoardsPageData = {
      ...global,
      trackedBoards: [],
      trackedStocks: [],
      initialMarks: {},
      initialStockOrder: {},
      initialBoardOrder: [],
      initialStages: {},
    };
    const ctx = await getReadContext();
    if (!ctx || !global.userId) return empty;
    const { supabase } = ctx;
    const userId = global.userId;

    const boardRows = await safeQuery<TrackedBoardRow>(
      "user_tracked_boards",
      (from, to, withCount) =>
        supabase
          .from("user_tracked_boards")
          .select(
            "id, source_board_key, source_name, source_start_date, source_grouped_date, source_end_date, name, status, ended_at, end_reason, pinned_at, is_mainline, created_at, updated_at",
            withCount ? { count: "exact" } : undefined
          )
          .eq("user_id", userId)
          .order("created_at", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as TrackedBoardRow[] | null,
            error: res.error,
            count: res.count,
          }))
    );
    if (boardRows.length === 0) return empty;

    const boardIds = boardRows.map((row) => row.id);
    const [stockRows, markRows, stageRows, orderRows, boardOrderRows] =
      await Promise.all([
      safeQuery<TrackedBoardStockRow>("user_tracked_board_stocks", (from, to, withCount) =>
        supabase
          .from("user_tracked_board_stocks")
          .select(
            "tracked_board_id, thscode, name, ticker, joined_date, source, status, removed_at, history_start_date, history_backfilled_at",
            withCount ? { count: "exact" } : undefined
          )
          .in("tracked_board_id", boardIds)
          .order("tracked_board_id", { ascending: true })
          .order("thscode", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as TrackedBoardStockRow[] | null,
            error: res.error,
            count: res.count,
          }))
      ),
      safeQuery<TrackedMarkRow>("user_tracked_board_marks", (from, to, withCount) =>
        supabase
          .from("user_tracked_board_marks")
          .select("tracked_board_id, thscode, mark", withCount ? { count: "exact" } : undefined)
          .in("tracked_board_id", boardIds)
          .order("tracked_board_id", { ascending: true })
          .order("thscode", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as TrackedMarkRow[] | null,
            error: res.error,
            count: res.count,
          }))
      ),
      safeQuery<TrackedStageRow>("user_tracked_board_stages", (from, to, withCount) =>
        supabase
          .from("user_tracked_board_stages")
          .select("tracked_board_id, trade_date, stage", withCount ? { count: "exact" } : undefined)
          .in("tracked_board_id", boardIds)
          .order("tracked_board_id", { ascending: true })
          .order("trade_date", { ascending: true })
          .range(from, to)
          .then((res) => ({
            data: res.data as TrackedStageRow[] | null,
            error: res.error,
            count: res.count,
          }))
      ),
      safeQuery<TrackedStockOrderRow>(
        "user_tracked_board_stock_order",
        (from, to, withCount) =>
          supabase
            .from("user_tracked_board_stock_order")
            .select(
              "tracked_board_id, thscode, sort_index",
              withCount ? { count: "exact" } : undefined
            )
            .in("tracked_board_id", boardIds)
            .order("tracked_board_id", { ascending: true })
            .order("sort_index", { ascending: true })
            .order("thscode", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as TrackedStockOrderRow[] | null,
              error: res.error,
              count: res.count,
            }))
      ),
      safeQuery<TrackedBoardOrderRow>(
        "user_tracked_board_order",
        (from, to, withCount) =>
          supabase
            .from("user_tracked_board_order")
            .select(
              "board_key, sort_index",
              withCount ? { count: "exact" } : undefined
            )
            .eq("user_id", userId)
            .order("sort_index", { ascending: true })
            .order("board_key", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as TrackedBoardOrderRow[] | null,
              error: res.error,
              count: res.count,
            }))
      ),
    ]);

    const trackedBoards: TrackedBoard[] = boardRows.map((row) => ({
      id: row.id,
      boardKey: row.id,
      sourceBoardKey: row.source_board_key,
      sourceName: row.source_name,
      sourceStartDate: row.source_start_date,
      sourceGroupedDate: row.source_grouped_date,
      sourceEndDate: row.source_end_date,
      name: row.name,
      status: row.status === "ended" ? "ended" : "active",
      endedAt: row.ended_at,
      endReason:
        row.end_reason === "manual" || row.end_reason === "inactive_10d"
          ? row.end_reason
          : null,
      pinnedAt: row.pinned_at,
      isMainline: Boolean(row.is_mainline),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    const trackedStocks: TrackedBoardStock[] = stockRows.map((row) => ({
      trackedBoardId: row.tracked_board_id,
      thscode: row.thscode,
      name: row.name,
      ticker: row.ticker ?? row.thscode.split(".")[0],
      joinedDate: row.joined_date,
      source: row.source === "manual" ? "manual" : "auto",
      status: row.status === "removed" ? "removed" : "active",
      removedAt: row.removed_at,
      historyStartDate: row.history_start_date,
      historyBackfilledAt: row.history_backfilled_at,
    }));

    const initialMarks: Record<string, Recognition> = {};
    for (const row of markRows) {
      const mark = normalizeRecognition(row.mark);
      if (mark) initialMarks[boardRowId(row.tracked_board_id, row.thscode)] = mark;
    }

    const validStages = new Set<string>(THEME_STAGES);
    const initialStages: Record<string, Record<string, ThemeStageLabel>> = {};
    for (const row of stageRows) {
      if (!validStages.has(row.stage)) continue;
      const byDate = initialStages[row.tracked_board_id] ?? {};
      byDate[row.trade_date] = row.stage as ThemeStageLabel;
      initialStages[row.tracked_board_id] = byDate;
    }

    const initialStockOrder: Record<string, string[]> = {};
    for (const row of orderRows) {
      const list = initialStockOrder[row.tracked_board_id];
      if (list) list.push(row.thscode);
      else initialStockOrder[row.tracked_board_id] = [row.thscode];
    }

    return {
      ...global,
      trackedBoards,
      trackedStocks,
      initialMarks,
      initialStockOrder,
      initialBoardOrder: boardOrderRows.map((row) => row.board_key),
      initialStages,
    };
  }
);

/** 板块发现 / 板块跟踪 / 盯盘助手 共用：全局事实 + 当前用户跟踪与标注 */
export const loadBoardsWorkspaceData = cache(
  async (): Promise<BoardsWorkspaceData> => {
    const [tracked, sourceMap] = await Promise.all([
      loadTrackedBoardsPageData(),
      loadTrackedSourceMap(),
    ]);
    return { ...tracked, ...sourceMap };
  }
);
