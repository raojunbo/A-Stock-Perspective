import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isDevAuthBypassEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";
import { boardRowId } from "@/lib/board-label";
import {
  createMergeGroupKey,
  type BoardMergeGroup,
  type CustomBoardStockRecord,
  type UserCustomBoard,
} from "@/lib/board-merge";
import { parseLimitUpBoardStyle } from "@/lib/limit-up-style";
import {
  CLEARED_RECOGNITION_MARK,
  THEME_STAGES,
  normalizeRecognition,
  type BoardRecord,
  type BoardRegistry,
  type BoardStockRecord,
  type Recognition,
  type StockDailyPrice,
  type ThemeStageLabel,
} from "@/lib/types";

/**
 * 板块库页面读取（Server Component 专用）：
 * - 使用 SSR cookie 会话客户端（受 RLS 保护）读取全局板块表与当前用户标记；
 * - 任何查询失败只 console.warn，返回空数据，不阻断页面；
 * - React.cache 做单次请求内去重。
 */

export type BoardPageData = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  /** 生效标记（手动 > 自动），key = `${boardKey}|${thscode}` */
  initialMarks: Record<string, Recognition>;
  /** 系统自动标记（用于区分来源与「恢复自动」） */
  autoMarks: Record<string, Recognition>;
  /** 当前登录用户 id；DEV_SKIP_AUTH / 未登录时为 null（标记只读） */
  marksUserId: string | null;
  /** 当前用户的临时板块合并组（只影响本人视图；未登录时为空，页面改用 localStorage） */
  merges: BoardMergeGroup[];
  /** 当前用户的自定义板块定义（独立数据表；未登录时为空，页面改用 localStorage） */
  customBoards: UserCustomBoard[];
  /** 自定义板块自己的股票池（含 member / manual 来源） */
  customBoardStocks: CustomBoardStockRecord[];
  /** 当前用户特别关注的板块 key（用于列表置顶；未登录时为空，页面改用 localStorage） */
  favoriteKeys: string[];
  /** 当前用户手动指定的短线情绪周期主线板块 key；null = 未指定（自动认定） */
  mainlineBoardKey: string | null;
  /** 当前用户板块内股票自定义顺序：board_key -> 按 sort_index 升序的 thscode（未登录时为空，页面改用 localStorage） */
  stockOrder: Record<string, string[]>;
  /** 当前用户手填的板块周期阶段：board_key -> 交易日 -> 阶段（未登录时为空，页面改用 localStorage） */
  cycleStages: Record<string, Record<string, ThemeStageLabel>>;
};

const EMPTY: BoardPageData = {
  registry: {},
  boardStocks: [],
  stockPricesByDay: {},
  initialMarks: {},
  autoMarks: {},
  marksUserId: null,
  merges: [],
  customBoards: [],
  customBoardStocks: [],
  favoriteKeys: [],
  mainlineBoardKey: null,
  stockOrder: {},
  cycleStages: {},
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

type MarkRow = {
  board_key: string;
  thscode: string;
  mark: string;
};

type CycleStageRow = {
  board_key: string;
  trade_date: string;
  stage: string;
};

type MergeRow = {
  group_key: string;
  name: string;
  board_keys: string[] | null;
};

type UserCustomBoardRow = {
  id: string;
  board_key: string;
  name: string;
  member_board_keys: string[] | null;
  created_at: string;
  updated_at: string;
};

type UserCustomBoardStockRow = {
  custom_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
  source: string | null;
};

type FavoriteRow = {
  board_key: string;
};

type StockOrderRow = {
  board_key: string;
  thscode: string;
  sort_index: number;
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

function shiftDate(date: string, offsetDays: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + offsetDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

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

/** 最新已入库交易日（行情表为空时返回 null） */
async function fetchLatestTradeDate(
  supabase: Awaited<ReturnType<typeof createClient>>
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

export const loadBoardPageData = cache(async (): Promise<BoardPageData> => {
  if (!isSupabaseConfigured()) return EMPTY;

  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    // 本地跳过鉴权（DEV_SKIP_AUTH）时没有登录会话，RLS 只对 authenticated 放行，
    // 因此开发环境改用 service_role 读取，保证页面能看到真实数据；生产环境不会走到这里。
    const devClient = isDevAuthBypassEnabled() ? createAdminClient() : null;
    supabase = devClient ?? (await createClient());
  } catch (error) {
    console.warn(
      "[boards/queries] 创建 Supabase 服务端客户端失败：",
      error instanceof Error ? error.message : error
    );
    return EMPTY;
  }

  // 用户会话与其他表查询并行，避免串行等待
  const userIdPromise: Promise<string | null> = isDevAuthBypassEnabled()
    ? Promise.resolve(null)
    : supabase.auth
        .getUser()
        .then(({ data }) => data.user?.id ?? null)
        .catch(() => null);

  const latestTradeDatePromise = fetchLatestTradeDate(supabase);

  const registryRowsPromise = safeQuery<BoardRegistryRow>(
    "board_registry",
    (from, to, withCount) =>
      supabase
        .from("board_registry")
        .select(
          "board_key, name, start_date, end_date, grouped_dates, created_at, updated_at",
          withCount ? { count: "exact" } : undefined
        )
        .order("board_key", { ascending: true })
        .range(from, to)
        .then((res) => ({
          data: res.data as BoardRegistryRow[] | null,
          error: res.error,
          count: res.count,
        }))
  );
  const boardStocksPromise = safeQuery<BoardStockRow>(
    "board_stocks",
    (from, to, withCount) =>
      supabase
        .from("board_stocks")
        .select(
          "board_key, thscode, name, ticker, joined_date",
          withCount ? { count: "exact" } : undefined
        )
        .order("board_key", { ascending: true })
        .order("thscode", { ascending: true })
        .range(from, to)
        .then((res) => ({
          data: res.data as BoardStockRow[] | null,
          error: res.error,
          count: res.count,
        }))
  );
  const autoMarksPromise = safeQuery<MarkRow>("board_auto_marks", (from, to, withCount) =>
    supabase
      .from("board_auto_marks")
      .select("board_key, thscode, mark", withCount ? { count: "exact" } : undefined)
      .order("board_key", { ascending: true })
      .order("thscode", { ascending: true })
      .range(from, to)
      .then((res) => ({
        data: res.data as MarkRow[] | null,
        error: res.error,
        count: res.count,
      }))
  );
  const userMarksPromise: Promise<MarkRow[]> = userIdPromise.then((userId) =>
    userId
      ? safeQuery<MarkRow>("board_user_marks", (from, to, withCount) =>
          supabase
            .from("board_user_marks")
            .select("board_key, thscode, mark", withCount ? { count: "exact" } : undefined)
            .eq("user_id", userId)
            .order("board_key", { ascending: true })
            .order("thscode", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as MarkRow[] | null,
              error: res.error,
              count: res.count,
            }))
        )
      : []
  );
  const userMergesPromise: Promise<MergeRow[]> = userIdPromise.then((userId) =>
    userId
      ? safeQuery<MergeRow>("user_board_merges", (from, to, withCount) =>
          supabase
            .from("user_board_merges")
            .select(
              "group_key, name, board_keys",
              withCount ? { count: "exact" } : undefined
            )
            .eq("user_id", userId)
            .order("group_key", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as MergeRow[] | null,
              error: res.error,
              count: res.count,
            }))
        )
      : []
  );
  const userFavoritesPromise: Promise<string[]> = userIdPromise.then((userId) =>
    userId
      ? safeQuery<FavoriteRow>("board_user_favorites", (from, to, withCount) =>
          supabase
            .from("board_user_favorites")
            .select("board_key", withCount ? { count: "exact" } : undefined)
            .eq("user_id", userId)
            .order("board_key", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as FavoriteRow[] | null,
              error: res.error,
              count: res.count,
            }))
        ).then((rows) => rows.map((row) => row.board_key))
      : []
  );
  const userMainlinePromise: Promise<string | null> = userIdPromise.then(
    async (userId) => {
      if (!userId) return null;
      try {
        const { data, error } = await supabase
          .from("user_mainline_board")
          .select("board_key")
          .eq("user_id", userId)
          .limit(1);
        if (error) throw error;
        const row = (data ?? [])[0] as { board_key?: string } | undefined;
        return row?.board_key ?? null;
      } catch (error) {
        console.warn(
          "[boards/queries] 查询 user_mainline_board 失败：",
          error instanceof Error ? error.message : error
        );
        return null;
      }
    }
  );
  const userStockOrderPromise: Promise<StockOrderRow[]> = userIdPromise.then((userId) =>
    userId
      ? safeQuery<StockOrderRow>("board_user_stock_order", (from, to, withCount) =>
          supabase
            .from("board_user_stock_order")
            .select(
              "board_key, thscode, sort_index",
              withCount ? { count: "exact" } : undefined
            )
            .eq("user_id", userId)
            .order("board_key", { ascending: true })
            .order("sort_index", { ascending: true })
            .order("thscode", { ascending: true })
            .range(from, to)
            .then((res) => ({
              data: res.data as StockOrderRow[] | null,
              error: res.error,
              count: res.count,
            }))
        )
      : []
  );
  const userCycleStagesPromise: Promise<CycleStageRow[]> = userIdPromise.then(
    (userId) =>
      userId
        ? safeQuery<CycleStageRow>(
            "board_user_cycle_stages",
            (from, to, withCount) =>
              supabase
                .from("board_user_cycle_stages")
                .select(
                  "board_key, trade_date, stage",
                  withCount ? { count: "exact" } : undefined
                )
                .eq("user_id", userId)
                .order("board_key", { ascending: true })
                .order("trade_date", { ascending: true })
                .range(from, to)
                .then((res) => ({
                  data: res.data as CycleStageRow[] | null,
                  error: res.error,
                  count: res.count,
                }))
          )
        : []
  );
  const customBoardsPromise: Promise<UserCustomBoardRow[]> = userIdPromise.then(
    (userId) =>
      userId
        ? safeQuery<UserCustomBoardRow>(
            "user_custom_boards",
            (from, to, withCount) =>
              supabase
                .from("user_custom_boards")
                .select(
                  "id, board_key, name, member_board_keys, created_at, updated_at",
                  withCount ? { count: "exact" } : undefined
                )
                .eq("user_id", userId)
                .order("created_at", { ascending: true })
                .range(from, to)
                .then((res) => ({
                  data: res.data as UserCustomBoardRow[] | null,
                  error: res.error,
                  count: res.count,
                }))
          )
        : []
  );
  const customBoardStocksPromise: Promise<UserCustomBoardStockRow[]> =
    customBoardsPromise.then((boards) =>
      boards.length > 0
        ? safeQuery<UserCustomBoardStockRow>(
            "user_custom_board_stocks",
            (from, to, withCount) =>
              supabase
                .from("user_custom_board_stocks")
                .select(
                  "custom_board_id, thscode, name, ticker, joined_date, source",
                  withCount ? { count: "exact" } : undefined
                )
                .in(
                  "custom_board_id",
                  boards.map((board) => board.id)
                )
                .order("custom_board_id", { ascending: true })
                .order("thscode", { ascending: true })
                .range(from, to)
                .then((res) => ({
                  data: res.data as UserCustomBoardStockRow[] | null,
                  error: res.error,
                  count: res.count,
                }))
          )
        : []
    );
  // 近 PRICE_WINDOW_DAYS 天行情：够回算连板数与涨停形态（需要 OHLC）
  const priceRowsPromise: Promise<StockDailyPriceRow[]> = latestTradeDatePromise.then(
    (latestDate) =>
      latestDate
        ? safeQuery<StockDailyPriceRow>(
            "stock_daily_prices",
            (from, to, withCount) =>
              supabase
                .from("stock_daily_prices")
                .select(
                  "thscode, trade_date, date_ms, ticker, open_price, high_price, low_price, close_price, prev_price, price_change, price_change_ratio_pct, volume, turnover, adjust, continue_day_cnt, limit_up_style, limit_up_time, open_times, seal_money, max_seal_money",
                  withCount ? { count: "exact" } : undefined
                )
                .gte("trade_date", shiftDate(latestDate, -PRICE_WINDOW_DAYS))
                .lte("trade_date", latestDate)
                .order("trade_date", { ascending: true })
                .order("thscode", { ascending: true })
                .range(from, to)
                .then((res) => ({
                  data: res.data as StockDailyPriceRow[] | null,
                  error: res.error,
                  count: res.count,
                }))
          )
        : Promise.resolve<StockDailyPriceRow[]>([])
  );

  const [
    registryRows,
    stockRows,
    autoRows,
    userRows,
    mergeRows,
    customBoardRows,
    customBoardStockRows,
    favoriteKeys,
    mainlineBoardKey,
    stockOrderRows,
    cycleStageRows,
    priceRows,
    userId,
  ] = await Promise.all([
    registryRowsPromise,
    boardStocksPromise,
    autoMarksPromise,
    userMarksPromise,
    userMergesPromise,
    customBoardsPromise,
    customBoardStocksPromise,
    userFavoritesPromise,
    userMainlinePromise,
    userStockOrderPromise,
    userCycleStagesPromise,
    priceRowsPromise,
    userIdPromise,
  ]);

  const registry: BoardRegistry = {};
  for (const row of registryRows) {
    const record: BoardRecord = {
      boardKey: row.board_key,
      name: row.name,
      startDate: row.start_date,
      endDate: row.end_date,
      groupedDates: Array.isArray(row.grouped_dates) ? row.grouped_dates : [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    registry[record.boardKey] = record;
  }

  const boardStocks: BoardStockRecord[] = stockRows.map((row) => ({
    boardKey: row.board_key,
    thscode: row.thscode,
    name: row.name,
    ticker: row.ticker ?? row.thscode.split(".")[0],
    joinedDate: row.joined_date,
  }));

  const stockPricesByDay: Record<string, Record<string, StockDailyPrice>> = {};
  for (const row of priceRows) {
    const price = rowToPrice(row);
    if (!stockPricesByDay[price.tradeDate]) stockPricesByDay[price.tradeDate] = {};
    stockPricesByDay[price.tradeDate][price.thscode] = price;
  }

  const autoMarks: Record<string, Recognition> = {};
  for (const row of autoRows) {
    const mark = normalizeRecognition(row.mark);
    if (mark) autoMarks[boardRowId(row.board_key, row.thscode)] = mark;
  }
  const userMarks: Record<string, Recognition> = {};
  const clearedMarkIds = new Set<string>();
  for (const row of userRows) {
    const rowId = boardRowId(row.board_key, row.thscode);
    if (row.mark === CLEARED_RECOGNITION_MARK) {
      clearedMarkIds.add(rowId);
      continue;
    }
    const mark = normalizeRecognition(row.mark);
    if (mark) userMarks[rowId] = mark;
  }
  const initialMarks: Record<string, Recognition> = {
    ...autoMarks,
    ...userMarks,
  };
  // 用户显式取消的标签优先于自动标记：生效值置空，但 autoMarks 保留以便「恢复自动」
  for (const rowId of clearedMarkIds) delete initialMarks[rowId];

  const merges: BoardMergeGroup[] = mergeRows
    .map((row): BoardMergeGroup | null => {
      const boardKeys = (row.board_keys ?? []).filter((key) => registry[key]);
      if (boardKeys.length < 2) return null;
      return {
        groupKey: row.group_key || createMergeGroupKey(boardKeys),
        name: row.name,
        boardKeys,
      };
    })
    .filter((item): item is BoardMergeGroup => item !== null);

  const customBoards: UserCustomBoard[] = customBoardRows.map((row) => ({
    id: row.id,
    boardKey: row.board_key,
    name: row.name,
    memberBoardKeys: Array.isArray(row.member_board_keys)
      ? [...new Set(row.member_board_keys)]
      : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  const customBoardKeyById = new Map(
    customBoards.map((board) => [board.id, board.boardKey])
  );
  const customBoardStocks: CustomBoardStockRecord[] = customBoardStockRows
    .map((row) => {
      const boardKey = customBoardKeyById.get(row.custom_board_id);
      if (!boardKey) return null;
      return {
        boardKey,
        thscode: row.thscode,
        name: row.name,
        ticker: row.ticker ?? "",
        joinedDate: row.joined_date,
        source: row.source === "manual" ? ("manual" as const) : ("member" as const),
      };
    })
    .filter((item): item is CustomBoardStockRecord => item !== null);

  const stockOrder: Record<string, string[]> = {};
  for (const row of stockOrderRows) {
    const list = stockOrder[row.board_key];
    if (list) list.push(row.thscode);
    else stockOrder[row.board_key] = [row.thscode];
  }

  const validStages = new Set<string>(THEME_STAGES);
  const cycleStages: Record<string, Record<string, ThemeStageLabel>> = {};
  for (const row of cycleStageRows) {
    if (!validStages.has(row.stage)) continue;
    const byDate = cycleStages[row.board_key] ?? {};
    byDate[row.trade_date] = row.stage as ThemeStageLabel;
    cycleStages[row.board_key] = byDate;
  }

  return {
    registry,
    boardStocks,
    stockPricesByDay,
    initialMarks,
    autoMarks,
    marksUserId: userId,
    merges,
    customBoards,
    customBoardStocks,
    favoriteKeys,
    mainlineBoardKey,
    stockOrder,
    cycleStages,
  };
});
