import { promises as fs } from "node:fs";
import path from "node:path";
import { maxPresetTradingDayCount } from "@/lib/date-range";
import type {
  LimitDownPoolItem,
  LimitUpPoolItem,
  MarketSnapshot,
  NarrativeTokenStat,
  TradingDay,
} from "@/lib/types";
import { fuyaoGet } from "./client";
import { buildConceptFusion } from "./concept-fusion";
import {
  readBoardRegistry,
  readStockPrices,
  writeBoardRegistry,
  writeBoardStocks,
  writeStockDailyPrices,
} from "./board-store";
import { syncTrackedPrices } from "./prices";

/**
 * 同花顺真实数据源（涨停原因分词板块流程，纯规则无 AI 语义分析）：
 * - 交易日历 → 最近 66 个已收盘交易日，逐日拉涨停池（原始涨停原因保留在缓存；跌停池/炸板池不再拉取）
 * - 概念融合：当日涨停原因拆词聚类（≥4 家成组）一 token 一板块；板块成员 = 当日原因含该分词的个股（多归属）
 * - 板块库：Supabase 全局板块库（涨停原因分词累积实例化，按龙头回撤 50% 结束跟踪），盘后作业每日 15:01 更新
 * - 跟踪股票池与每日行情：board_stocks 入池后永久保留；stock_daily_prices 按股票记录每日行情（仅同花顺扶摇接口）
 * - 逐日分词台账（全部 token 含噪声过滤/未达阈值）落盘 .data/fuyao/narratives，供分词优化回溯
 * - 融合产物落盘 .data/fuyao/fusion.json，会话内直接复用；盘后作业经 /api/cron/daily 强制重建
 * - 每日原始涨停池落盘 .data/fuyao/pools，历史数据不变可长期复用
 */

const CACHE_ROOT = path.join(process.cwd(), ".data", "fuyao");
const POOLS_DIR = path.join(CACHE_ROOT, "pools");
const NARRATIVES_DIR = path.join(CACHE_ROOT, "narratives");
const FUSION_FILE = path.join(CACHE_ROOT, "fusion.json");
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

async function loadDayPools(day: TradingDay): Promise<RawPools> {
  const cached = await readCachedPools(day.date);
  if (cached) return cached;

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

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );
  return results;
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

async function buildLiveSnapshot(): Promise<MarketSnapshot> {
  const days = await fetchRecentTradingDays(maxPresetTradingDayCount());
  if (days.length === 0) throw new Error("同花顺交易日历返回为空");

  const poolsByDay = await mapWithConcurrency(days, 4, loadDayPools);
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
    const synced = await syncTrackedPrices({
      days,
      boardStocks: fusion.boardStocks,
      registry: fusion.boardRegistry,
      existingPrices,
    });
    if (synced.prices.length > 0) {
      // 用补齐后的每日行情重新推演生命周期（龙头回撤 50% → 结束跟踪）
      fusion = buildConceptFusion({
        days,
        poolsByDay,
        registry: registryRead.registry,
        stockPricesByDay: synced.merged,
      });
    }
    await writeBoardRegistry(fusion.boardRegistry);
    await writeBoardStocks(fusion.boardStocks);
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
    boardStages: fusion.boardStages,
  };
}

type FusionCache = {
  sessionKey: string;
  generatedAt: number;
  snapshot: MarketSnapshot;
};

async function readFusionCache(key: string): Promise<MarketSnapshot | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(FUSION_FILE, "utf8")) as FusionCache;
    if (parsed?.sessionKey === key && parsed.snapshot?.days) return parsed.snapshot;
  } catch {
    // 无缓存
  }
  return null;
}

async function writeFusionCache(key: string, snapshot: MarketSnapshot): Promise<void> {
  try {
    await fs.mkdir(CACHE_ROOT, { recursive: true });
    await fs.writeFile(
      FUSION_FILE,
      JSON.stringify({
        sessionKey: key,
        generatedAt: Date.now(),
        snapshot,
      } satisfies FusionCache)
    );
  } catch {
    // 写盘失败（只读环境等）不影响本次使用
  }
}

let liveCache: { key: string; snapshot: MarketSnapshot } | null = null;
let liveInflight: { key: string; promise: Promise<MarketSnapshot> } | null = null;

function sessionKey(): string {
  const now = shanghaiNow();
  return `${now.ymd}:${now.minutes >= SESSION_CLOSED_MINUTES ? "closed" : "open"}`;
}

/** 会话内优先读取 fusion.json 产物，缺失或过期时现算并落盘 */
export async function getLiveSnapshot(): Promise<MarketSnapshot> {
  const key = sessionKey();
  if (liveCache?.key === key) return liveCache.snapshot;
  if (liveInflight?.key === key) return liveInflight.promise;

  const promise = (async () => {
    const cached = await readFusionCache(key);
    if (cached) return cached;
    const snapshot = await buildLiveSnapshot();
    await writeFusionCache(key, snapshot);
    return snapshot;
  })()
    .then((snapshot) => {
      liveCache = { key, snapshot };
      return snapshot;
    })
    .finally(() => {
      if (liveInflight?.key === key) liveInflight = null;
    });

  liveInflight = { key, promise };
  return promise;
}

/** 盘后作业入口：跳过缓存强制重建融合数据并落盘（/api/cron/daily 调用） */
export async function refreshLiveSnapshot(): Promise<MarketSnapshot> {
  const key = sessionKey();
  const snapshot = await buildLiveSnapshot();
  await writeFusionCache(key, snapshot);
  liveCache = { key, snapshot };
  return snapshot;
}

export type MarketDataSource =
  | { kind: "live"; asOf: string }
  | { kind: "error"; error: string };

export type WorkbenchData = {
  snapshot: MarketSnapshot;
  source: MarketDataSource;
};

const EMPTY_SNAPSHOT: MarketSnapshot = {
  days: [],
  limitUpByDay: {},
  limitDownByDay: {},
  extraQuotesByDay: {},
  themeBoards: {},
};

/** 工作台数据入口：同花顺真实数据；接口不可用时返回错误态，不做本地模拟回退 */
export async function getWorkbenchData(): Promise<WorkbenchData> {
  try {
    const snapshot = await getLiveSnapshot();
    return {
      snapshot,
      source: {
        kind: "live",
        asOf: snapshot.days[snapshot.days.length - 1]?.date ?? "",
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[fuyao] 同花顺数据加载失败：", message);
    return {
      snapshot: EMPTY_SNAPSHOT,
      source: { kind: "error", error: message },
    };
  }
}
