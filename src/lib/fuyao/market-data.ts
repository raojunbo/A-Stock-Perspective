import { promises as fs } from "node:fs";
import path from "node:path";
import { maxPresetTradingDayCount } from "@/lib/date-range";
import type {
  LimitDownPoolItem,
  LimitUpPoolItem,
  MarketDailyStat,
  MarketSnapshot,
  NarrativeTokenStat,
  TradingDay,
} from "@/lib/types";
import { fuyaoGet } from "./client";
import { buildConceptFusion, type FusionPools } from "./concept-fusion";
import {
  readBoardRegistry,
  readMarketDailyStatDates,
  readStockPrices,
  writeBoardRegistry,
  writeBoardStocks,
  writeMarketDailyStats,
  writeStockDailyPrices,
} from "./board-store";
import {
  autoEndInactiveTrackedBoards,
  readAllTrackedBoardStocks,
  syncAllTrackedBoardStocks,
} from "./tracked-boards";
import { TRACKED_INACTIVE_END_TRADING_DAYS } from "@/lib/tracked-boards";
import { backfillPendingManualStocks } from "./historical-prices";
import { syncTrackedPrices } from "./prices";

/**
 * 同花顺真实数据源（涨停原因分词板块流程，纯规则无 AI 语义分析）：
 * - 只由定时任务（/api/cron/daily）抓取与构建：最近收盘日涨停池 + 数据库中缺失的当日行情，全程增量
 * - 页面请求只读 Supabase 三表（板块实例/成员/每日行情）并现算快照，不发起任何同花顺请求
 * - 概念融合：当日涨停原因拆词聚类（≥4 家成组）一 token 一板块；板块成员 = 当日原因含该分词的个股（多归属）
 * - 板块库：Supabase 全局板块库（涨停原因分词累积实例化，按龙头回撤 50% 结束跟踪）
 * - 跟踪股票池与每日行情：board_stocks 入池后永久保留；stock_daily_prices 按股票记录每日行情
 * - 逐日分词台账（全部 token 含噪声过滤/未达阈值）落盘 .data/fuyao/narratives，供分词优化回溯
 * - 每日原始涨停池落盘 .data/fuyao/pools，历史数据不变可长期复用
 */

const CACHE_ROOT = path.join(process.cwd(), ".data", "fuyao");
const POOLS_DIR = path.join(CACHE_ROOT, "pools");
const NARRATIVES_DIR = path.join(CACHE_ROOT, "narratives");
const SH_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 24 * 3600_000;
/** 收盘后多久视为当日数据已定稿（15:01 与盘后定时作业对齐） */
const SESSION_CLOSED_MINUTES = 15 * 60 + 1;

type ApiLimitUpItem = {
  thscode: string | null;
  ticker?: string | null;
  name: string;
  is_st?: boolean;
  is_new?: boolean;
  last_price?: number;
  price_change_ratio_pct?: number;
  limit_up_time?: string;
  limit_up_reason?: string | null;
  continue_day_text?: string;
  continue_day_cnt?: number;
  seal_money?: number;
  max_seal_money?: number;
  open_times?: number | null;
};

type PagedData<T> = {
  item: T[];
  pagination: { total: number; pages: number; page: number; size: number };
};

type RawPools = {
  limitUp: LimitUpPoolItem[];
  limitDown: LimitDownPoolItem[];
  extra: LimitDownPoolItem[];
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function shanghaiNow(): { ymd: string; minutes: number } {
  const t = new Date(Date.now() + SH_OFFSET_MS);
  return {
    ymd: `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`,
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

function isoFromYmd(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

function num(value: number | undefined | null, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** thscode 缺失时按 ticker 推断交易所后缀 */
function normalizeThscode(thscode: string | null | undefined, ticker?: string | null): string {
  const code = thscode?.trim();
  if (code && code.includes(".")) return code;
  const digits = (code ?? ticker ?? "").trim();
  if (/^(6|9)/.test(digits)) return `${digits}.SH`;
  if (/^(4|8)/.test(digits)) return `${digits}.BJ`;
  return `${digits}.SZ`;
}

async function fetchPaged<T>(endpoint: string, dateMs: number): Promise<T[]> {
  const first = await fuyaoGet<PagedData<T>>(endpoint, {
    date_ms: dateMs,
    page: 1,
    size: 200,
  });
  const items = [...first.item];
  for (let page = 2; page <= first.pagination.pages; page += 1) {
    const next = await fuyaoGet<PagedData<T>>(endpoint, {
      date_ms: dateMs,
      page,
      size: 200,
    });
    items.push(...next.item);
  }
  return items;
}

function toLimitUpItem(item: ApiLimitUpItem): LimitUpPoolItem {
  return {
    thscode: normalizeThscode(item.thscode, item.ticker),
    ticker: item.ticker?.trim() || normalizeThscode(item.thscode, item.ticker).slice(0, 6),
    name: item.name,
    is_st: Boolean(item.is_st),
    is_new: Boolean(item.is_new),
    last_price: num(item.last_price),
    price_change_ratio_pct: num(item.price_change_ratio_pct),
    limit_up_time: item.limit_up_time ?? "",
    limit_up_reason: item.limit_up_reason ?? null,
    continue_day_text: item.continue_day_text ?? "",
    continue_day_cnt: num(item.continue_day_cnt),
    seal_money: num(item.seal_money),
    max_seal_money: num(item.max_seal_money),
    open_times: item.open_times ?? null,
  };
}

/** 最近 N 个已收盘交易日（使用同花顺交易日历，自动跳过节假日） */
async function fetchRecentTradingDays(count: number): Promise<TradingDay[]> {
  const now = shanghaiNow();
  const start = new Date(Date.now() - 400 * DAY_MS + SH_OFFSET_MS);
  const startYmd = `${start.getUTCFullYear()}${pad(start.getUTCMonth() + 1)}${pad(start.getUTCDate())}`;
  const data = await fuyaoGet<{ item: { date_ms: number; date: string }[] }>(
    "/api/a-share/calendar/trading-days",
    { start_date: startYmd, end_date: now.ymd }
  );

  const completed = data.item
    .filter(
      (day) =>
        day.date < now.ymd ||
        (day.date === now.ymd && now.minutes >= SESSION_CLOSED_MINUTES)
    )
    .map((day) => ({ date: isoFromYmd(day.date), dateMs: day.date_ms }));

  return completed.slice(-count);
}

async function readCachedPools(date: string): Promise<RawPools | null> {
  try {
    const raw = await fs.readFile(path.join(POOLS_DIR, `${date}.json`), "utf8");
    const parsed = JSON.parse(raw) as Partial<RawPools>;
    if (Array.isArray(parsed.limitUp)) {
      return {
        limitUp: parsed.limitUp,
        limitDown: Array.isArray(parsed.limitDown) ? parsed.limitDown : [],
        extra: Array.isArray(parsed.extra) ? parsed.extra : [],
      };
    }
  } catch {
    // 未缓存
  }
  return null;
}

async function fetchDayPools(day: TradingDay): Promise<RawPools> {
  // 跌停池、炸板池暂不需要：非涨停行情由 stock_daily_prices 提供
  const limitUp = await fetchPaged<ApiLimitUpItem>(
    "/api/a-share/special-data/limit-up-pool",
    day.dateMs
  );

  const pools: RawPools = {
    limitUp: limitUp.map(toLimitUpItem),
    limitDown: [],
    extra: [],
  };

  try {
    await fs.mkdir(POOLS_DIR, { recursive: true });
    await fs.writeFile(path.join(POOLS_DIR, `${day.date}.json`), JSON.stringify(pools));
  } catch {
    // 落盘失败（只读环境等）时仅用内存数据
  }

  return pools;
}

/**
 * 分词台账落盘：narratives/{date}.json，不存在才写
 * （首次补齐窗口内全部交易日，之后每日增量 1 个；历史数据定稿不变）。
 */
async function writeNarrativeLedgers(
  days: TradingDay[],
  ledgerByDay: Record<string, NarrativeTokenStat[]>
): Promise<void> {
  try {
    await fs.mkdir(NARRATIVES_DIR, { recursive: true });
    for (const day of days) {
      const file = path.join(NARRATIVES_DIR, `${day.date}.json`);
      const tokens = ledgerByDay[day.date];
      if (!tokens) continue;
      try {
        await fs.access(file);
        continue;
      } catch {
        // 尚无台账，写入
      }
      await fs.writeFile(file, JSON.stringify({ date: day.date, tokens }));
    }
  } catch {
    // 写盘失败（只读环境等）不影响本次使用
  }
}

/** 融合 + 板块库写回 + 当日行情同步（仅定时任务调用） */
async function fuseAndSync(
  days: TradingDay[],
  poolsByDay: FusionPools[]
): Promise<MarketSnapshot> {
  // 跌停池、炸板池不再拉取；非涨停行情由 stock_daily_prices 提供
  const limitDownByDay: Record<string, LimitDownPoolItem[]> = {};
  days.forEach((day) => {
    limitDownByDay[day.date] = [];
  });

  const registryRead = await readBoardRegistry();
  const existingPrices = await readStockPrices(days);
  let fusion = buildConceptFusion({
    days,
    poolsByDay,
    registry: registryRead.ok ? registryRead.registry : {},
    stockPricesByDay: existingPrices,
  });
  await writeNarrativeLedgers(days, fusion.ledgerByDay);

  if (registryRead.ok) {
    // 1) 先落库当日板块事实，后续 syncAllTrackedBoardStocks 才能读到当日新增成员
    await writeBoardRegistry(fusion.boardRegistry);
    await writeBoardStocks(fusion.boardStocks);
    // 2) 把系统新增成员同步到用户跟踪股票表（已结束跟踪的板块不接收）
    await syncAllTrackedBoardStocks();
    // 2.1) 连续 10 个交易日无新增自动股票的跟踪板块自动停止跟踪（在读取行情前执行，当天即停止请求）
    if (days.length > TRACKED_INACTIVE_END_TRADING_DAYS) {
      const cutoffDate =
        days[days.length - 1 - TRACKED_INACTIVE_END_TRADING_DAYS].date;
      const endedCount = await autoEndInactiveTrackedBoards(cutoffDate);
      if (endedCount > 0) {
        console.log(
          `[tracked-boards] 自动停止 ${endedCount} 个连续 ${TRACKED_INACTIVE_END_TRADING_DAYS} 个交易日无新增的跟踪板块`
        );
      }
    }
    // 3) 重试待回补历史行情的手动股票
    await backfillPendingManualStocks();
    // 4) 读取全部未结束跟踪板块的 active 股票（含原板块已结束、手动股票）
    const extraTrackedStocks = await readAllTrackedBoardStocks();
    const synced = await syncTrackedPrices({
      latestDate: days[days.length - 1].date,
      boardStocks: fusion.boardStocks,
      registry: fusion.boardRegistry,
      existingPrices,
      limitUpPool: poolsByDay[poolsByDay.length - 1]?.limitUp ?? [],
      extraStocks: extraTrackedStocks,
    });
    if (synced.prices.length > 0) {
      // 用补齐后的每日行情重新推演生命周期（龙头回撤 50% → 结束跟踪），再二次写回
      fusion = buildConceptFusion({
        days,
        poolsByDay,
        registry: registryRead.registry,
        stockPricesByDay: synced.merged,
      });
      await writeBoardRegistry(fusion.boardRegistry);
      await writeBoardStocks(fusion.boardStocks);
      await syncAllTrackedBoardStocks();
    }
    await writeStockDailyPrices(synced.prices);
  }

  return {
    days,
    limitUpByDay: fusion.limitUpByDay,
    limitDownByDay,
    extraQuotesByDay: {},
    themeBoards: fusion.themeBoards,
    boardOrder: fusion.boardOrder,
    boardMeta: fusion.boardMeta,
  };
}

/**
 * 定时任务构建（增量）：只取最近收盘日涨停池，历史交易日仅读本地缓存，缺失就跳过。
 * - 当最近收盘日就是今天时强制重拉，避免盘中缓存的半成品数据被收盘后复用；
 * - 冷启动（无缓存）时窗口只有最近收盘日一天。
 */
async function buildIncrementalSnapshot(): Promise<MarketSnapshot> {
  const calendar = await fetchRecentTradingDays(maxPresetTradingDayCount());
  if (calendar.length === 0) throw new Error("同花顺交易日历返回为空");

  const latestDate = calendar[calendar.length - 1].date;
  const today = isoFromYmd(shanghaiNow().ymd);
  const days: TradingDay[] = [];
  const poolsByDay: FusionPools[] = [];

  for (const day of calendar) {
    const cached = await readCachedPools(day.date);
    const isLatest = day.date === latestDate;
    if (isLatest && (day.date === today || !cached)) {
      poolsByDay.push(await fetchDayPools(day));
      days.push(day);
      continue;
    }
    if (!cached) continue;
    poolsByDay.push(cached);
    days.push(day);
  }

  return fuseAndSync(days, poolsByDay);
}

/** 单次盘后任务最多回补的全市场情绪统计交易日数（首次运行后分几次补齐） */
const SYNC_MARKET_STATS_BATCH = 20;

type ApiPoolItem = {
  thscode?: string | null;
  continue_day_cnt?: number;
};

/**
 * 全市场情绪统计：对缺少记录的交易日抓涨停池 / 跌停池 / 炸板池，
 * 汇总家数写入 market_daily_stats（涨停池为空视为无交易数据，跳过）。
 */
async function syncMarketDailyStats(): Promise<void> {
  try {
    const calendar = await fetchRecentTradingDays(maxPresetTradingDayCount());
    if (calendar.length === 0) return;
    const existing = await readMarketDailyStatDates();
    const missing = calendar
      .filter((day) => !existing.has(day.date))
      .slice(-SYNC_MARKET_STATS_BATCH);
    if (missing.length === 0) return;

    const rows: MarketDailyStat[] = [];
    for (const day of missing) {
      const [limitUp, limitDown, limitBreak] = await Promise.all([
        fetchPaged<ApiLimitUpItem>(
          "/api/a-share/special-data/limit-up-pool",
          day.dateMs
        ),
        fetchPaged<ApiPoolItem>(
          "/api/a-share/special-data/limit-down-pool",
          day.dateMs
        ),
        fetchPaged<ApiPoolItem>(
          "/api/a-share/special-data/limit-break-pool",
          day.dateMs
        ),
      ]);
      if (limitUp.length === 0) continue;
      rows.push({
        tradeDate: day.date,
        limitUpCount: limitUp.length,
        limitDownCount: limitDown.length,
        limitBreakCount: limitBreak.length,
        continuedCount: limitUp.filter((item) => num(item.continue_day_cnt) >= 2)
          .length,
      });
    }
    await writeMarketDailyStats(rows);
  } catch (error) {
    console.warn(
      "[market-data] 同步全市场情绪统计失败：",
      error instanceof Error ? error.message : error
    );
  }
}

/** 定时任务入口：增量抓取最近收盘日涨停池与缺失行情，重算融合并落库（/api/cron/daily 调用） */
export async function refreshLiveSnapshot(): Promise<MarketSnapshot> {
  const snapshot = await buildIncrementalSnapshot();
  await syncMarketDailyStats();
  return snapshot;
}

