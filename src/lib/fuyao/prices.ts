import type {
  BoardRegistry,
  BoardStockRecord,
  LimitUpPoolItem,
  StockDailyPrice,
} from "@/lib/types";
import { deriveDailyLimitUpFields } from "@/lib/limit-up-style";
import { fuyaoGet } from "./client";

/**
 * 跟踪股票行情同步（仅定时任务调用，仅同花顺扶摇接口）：
 * - 当日快照：/api/a-share/prices/snapshot（thscodes 批量，不分页）
 * - 只请求数据库中尚无当日价格的个股，已有价格直接跳过；不做任何历史回填
 * - 当日进涨停池的个股，落库时一并写入连板数/涨停形态/涨停时间/开板次数/封单额
 * 字段与接口返回对齐。
 */

type SnapshotItem = {
  thscode: string;
  ticker?: string;
  volume?: number;
  turnover?: number;
  last_price?: number;
  price_change?: number;
  price_change_ratio_pct?: number;
  open_price?: number;
  high_price?: number;
  low_price?: number;
  prev_price?: number;
};

type SnapshotResponse = {
  timestamp?: number | null;
  total?: number;
  item: SnapshotItem[];
};

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 当日行情快照 → StockDailyPrice（adjust = none） */
export async function fetchSnapshotPrices(
  tradeDate: string,
  thscodes: string[]
): Promise<StockDailyPrice[]> {
  if (thscodes.length === 0) return [];
  const unique = [...new Set(thscodes)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 100) {
    chunks.push(unique.slice(i, i + 100));
  }
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const prices: StockDailyPrice[] = [];
      try {
        const data = await fuyaoGet<SnapshotResponse>("/api/a-share/prices/snapshot", {
          thscodes: chunk.join(","),
        });
        for (const item of data.item ?? []) {
          const thscode = item.thscode;
          if (!thscode) continue;
          const closePrice = num(item.last_price);
          if (closePrice <= 0) continue;
          prices.push({
            thscode,
            tradeDate,
            ticker: item.ticker?.trim() || thscode.split(".")[0],
            openPrice: num(item.open_price),
            highPrice: num(item.high_price),
            lowPrice: num(item.low_price),
            closePrice,
            prevPrice: num(item.prev_price),
            priceChange: num(item.price_change),
            priceChangeRatioPct: num(item.price_change_ratio_pct),
            volume: num(item.volume),
            turnover: num(item.turnover),
            adjust: "none",
          });
        }
      } catch (error) {
        console.warn(
          "[prices] 拉取行情快照失败：",
          error instanceof Error ? error.message : error
        );
      }
      return prices;
    })
  );
  return results.flat();
}

export function mergePriceMaps(
  existing: Record<string, Record<string, StockDailyPrice>>,
  additions: StockDailyPrice[]
): Record<string, Record<string, StockDailyPrice>> {
  const merged: Record<string, Record<string, StockDailyPrice>> = {};
  for (const [date, byCode] of Object.entries(existing)) {
    merged[date] = { ...byCode };
  }
  for (const price of additions) {
    if (!merged[price.tradeDate]) merged[price.tradeDate] = {};
    merged[price.tradeDate][price.thscode] = price;
  }
  return merged;
}

/**
 * 同步跟踪股票当日行情（增量）：
 * - 只处理仍在跟踪的板块成员；
 * - 数据库中已有当日价格的股票直接跳过，只请求缺失部分；
 * - 当日涨停池内的个股补齐派生字段后入库，页面直接读列。
 */
export async function syncTrackedPrices(input: {
  latestDate: string;
  boardStocks: BoardStockRecord[];
  registry: BoardRegistry;
  existingPrices: Record<string, Record<string, StockDailyPrice>>;
  /** 当日涨停池（落库时写入连板数、涨停形态、封单额等派生字段） */
  limitUpPool: LimitUpPoolItem[];
  /** 活跃自定义板块的股票（含手动股票）：即使其原成员板块已结束也继续同步行情 */
  extraStocks?: BoardStockRecord[];
}): Promise<{ prices: StockDailyPrice[]; merged: Record<string, Record<string, StockDailyPrice>> }> {
  const {
    latestDate,
    boardStocks,
    registry,
    existingPrices,
    limitUpPool,
    extraStocks = [],
  } = input;

  const activeBoardKeys = new Set(
    Object.values(registry)
      .filter((record) => record.endDate === null || record.endDate >= latestDate)
      .map((record) => record.boardKey)
  );

  // 股票 -> 最早入池日期（仅仍在跟踪的实例成员）
  const joinedByCode = new Map<string, string>();
  for (const stock of boardStocks) {
    if (!activeBoardKeys.has(stock.boardKey)) continue;
    if (stock.joinedDate > latestDate) continue;
    const prev = joinedByCode.get(stock.thscode);
    if (!prev || stock.joinedDate < prev) {
      joinedByCode.set(stock.thscode, stock.joinedDate);
    }
  }
  for (const stock of extraStocks) {
    if (stock.joinedDate > latestDate) continue;
    const prev = joinedByCode.get(stock.thscode);
    if (!prev || stock.joinedDate < prev) {
      joinedByCode.set(stock.thscode, stock.joinedDate);
    }
  }
  const trackedCodes = [...joinedByCode.keys()];
  if (trackedCodes.length === 0) {
    return { prices: [], merged: existingPrices };
  }

  // 数据库已有当日价格的个股不再请求
  const latestExisting = existingPrices[latestDate] ?? {};
  const missingCodes = trackedCodes.filter((code) => !latestExisting[code]);
  const fetched = await fetchSnapshotPrices(latestDate, missingCodes);

  // 当日涨停池内的个股补齐派生字段（连板数/形态/封单），随行情一起入库
  const limitUpByCode = new Map(limitUpPool.map((item) => [item.thscode, item]));
  const nameByCode = new Map<string, string>();
  for (const stock of boardStocks) {
    if (!nameByCode.has(stock.thscode)) nameByCode.set(stock.thscode, stock.name);
  }
  for (const stock of extraStocks) {
    if (!nameByCode.has(stock.thscode)) nameByCode.set(stock.thscode, stock.name);
  }
  const prices = fetched.map((price) => {
    const item = limitUpByCode.get(price.thscode);
    if (!item) return price;
    return {
      ...price,
      ...deriveDailyLimitUpFields(
        item,
        price,
        nameByCode.get(price.thscode) ?? item.name
      ),
    };
  });

  return { prices, merged: mergePriceMaps(existingPrices, prices) };
}
