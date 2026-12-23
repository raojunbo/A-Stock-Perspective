import type {
  BoardRegistry,
  BoardStockRecord,
  StockDailyPrice,
  TradingDay,
} from "@/lib/types";
import { fuyaoGet } from "./client";

/**
 * 跟踪股票每日行情（仅使用同花顺扶摇接口）：
 * - 当日增量：/api/a-share/prices/snapshot（thscodes 批量，不分页）
 * - 历史回填：/api/a-share/prices/historical-batch（单次最多 10 只，interval=1d，adjust=forward）
 * 字段与接口返回对齐；历史缺失的 prev_price/price_change/price_change_ratio_pct 由相邻收盘价推算。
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

type PriceBarItem = {
  date_ms: number;
  open_price?: number;
  high_price?: number;
  low_price?: number;
  close_price?: number;
  volume?: number;
  turnover?: number;
};

type HistoricalBatchResponse = {
  interval: string;
  adjust: string;
  item: {
    thscode: string;
    timestamp?: number | null;
    item: PriceBarItem[];
  }[];
};

const SH_OFFSET_MS = 8 * 3600_000;

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** date_ms（UTC 毫秒）→ 上海时区交易日 YYYY-MM-DD */
export function tradeDateFromMs(dateMs: number): string {
  const date = new Date(dateMs + SH_OFFSET_MS);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dateToMs(isoDate: string, endOfDay = false): number {
  return Date.parse(
    `${isoDate}T${endOfDay ? "23:59:59" : "00:00:00"}+08:00`
  );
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

/** 批量历史 K 线（10 只/批）→ StockDailyPrice（adjust = forward） */
export async function fetchHistoricalPrices(
  thscodes: string[],
  startDate: string,
  endDate: string
): Promise<StockDailyPrice[]> {
  if (thscodes.length === 0) return [];
  const unique = [...new Set(thscodes)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 10) {
    chunks.push(unique.slice(i, i + 10));
  }
  const start = dateToMs(startDate);
  const end = dateToMs(endDate, true);
  const results = await mapWithConcurrency(chunks, 3, async (chunk) => {
    try {
      const data = await fuyaoGet<HistoricalBatchResponse>(
        "/api/a-share/prices/historical-batch",
        {
          thscodes: chunk.join(","),
          interval: "1d",
          start,
          end,
          adjust: "forward",
        }
      );
      const prices: StockDailyPrice[] = [];
      for (const group of data.item ?? []) {
        const thscode = group.thscode;
        if (!thscode) continue;
        const ticker = thscode.split(".")[0];
        const bars = [...(group.item ?? [])].sort((a, b) => a.date_ms - b.date_ms);
        let prevClose = 0;
        for (const bar of bars) {
          const tradeDate = tradeDateFromMs(bar.date_ms);
          const closePrice = num(bar.close_price);
          if (closePrice <= 0) continue;
          const prevPrice = prevClose;
          const priceChange = prevPrice > 0 ? round(closePrice - prevPrice) : 0;
          const ratioPct =
            prevPrice > 0 ? round(((closePrice - prevPrice) / prevPrice) * 100) : 0;
          prices.push({
            thscode,
            tradeDate,
            dateMs: bar.date_ms,
            ticker,
            openPrice: num(bar.open_price),
            highPrice: num(bar.high_price),
            lowPrice: num(bar.low_price),
            closePrice,
            prevPrice,
            priceChange,
            priceChangeRatioPct: ratioPct,
            volume: num(bar.volume),
            turnover: num(bar.turnover),
            adjust: "forward",
          });
          prevClose = closePrice;
        }
      }
      return prices;
    } catch (error) {
      console.warn(
        "[prices] 拉取历史 K 线失败：",
        error instanceof Error ? error.message : error
      );
      return [];
    }
  });
  return results.flat();
}

export function indexPricesByDay(
  prices: StockDailyPrice[]
): Record<string, Record<string, StockDailyPrice>> {
  const result: Record<string, Record<string, StockDailyPrice>> = {};
  for (const price of prices) {
    if (!result[price.tradeDate]) result[price.tradeDate] = {};
    result[price.tradeDate][price.thscode] = price;
  }
  return result;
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
 * 同步跟踪股票行情：
 * - 仍在跟踪实例的成员：拉取最新交易日快照（覆盖当日）；
 * - 缺失的历史交易日：按 joined_date 前 1 个交易日起批量回填（只补缺失）。
 * 返回新增/更新的价格列表与合并后的价格映射。
 */
export async function syncTrackedPrices(input: {
  days: TradingDay[];
  boardStocks: BoardStockRecord[];
  registry: BoardRegistry;
  existingPrices: Record<string, Record<string, StockDailyPrice>>;
}): Promise<{ prices: StockDailyPrice[]; merged: Record<string, Record<string, StockDailyPrice>> }> {
  const { days, boardStocks, registry, existingPrices } = input;
  const latestDate = days[days.length - 1]?.date;
  if (!latestDate) {
    return { prices: [], merged: existingPrices };
  }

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
  const trackedCodes = [...joinedByCode.keys()];
  if (trackedCodes.length === 0) {
    return { prices: [], merged: existingPrices };
  }

  const dayIndexByDate = new Map(days.map((day, index) => [day.date, index]));
  const existingKeys = new Set<string>();
  for (const [date, byCode] of Object.entries(existingPrices)) {
    for (const code of Object.keys(byCode)) {
      existingKeys.add(`${date}|${code}`);
    }
  }

  const collected: StockDailyPrice[] = [];
  const collectedKeys = new Set<string>();

  // 1) 当日快照（仍在跟踪的成员）
  const snapshot = await fetchSnapshotPrices(latestDate, trackedCodes);
  for (const price of snapshot) {
    const key = `${price.tradeDate}|${price.thscode}`;
    collected.push(price);
    collectedKeys.add(key);
  }

  // 2) 历史回填：找出每只股票缺失的日期（从 joined_date 前 1 个交易日开始）
  const neededByCode = new Map<string, Set<string>>();
  const missingCodes = new Set<string>();
  for (const [code, joinedDate] of joinedByCode) {
    const joinedIndex = dayIndexByDate.get(joinedDate);
    const startIndex = joinedIndex !== undefined && joinedIndex > 0 ? joinedIndex - 1 : 0;
    const needed = new Set<string>();
    for (let i = startIndex; i < days.length; i += 1) {
      const date = days[i].date;
      const key = `${date}|${code}`;
      if (existingKeys.has(key) || collectedKeys.has(key)) continue;
      needed.add(date);
    }
    if (needed.size > 0) {
      neededByCode.set(code, needed);
      missingCodes.add(code);
    }
  }

  if (missingCodes.size > 0) {
    let earliest = latestDate;
    for (const code of missingCodes) {
      const needed = neededByCode.get(code);
      if (!needed) continue;
      for (const date of needed) {
        if (date < earliest) earliest = date;
      }
    }
    const historical = await fetchHistoricalPrices(
      [...missingCodes],
      earliest,
      latestDate
    );
    for (const price of historical) {
      const key = `${price.tradeDate}|${price.thscode}`;
      if (existingKeys.has(key) || collectedKeys.has(key)) continue;
      const needed = neededByCode.get(price.thscode);
      if (!needed || !needed.has(price.tradeDate)) continue;
      collected.push(price);
      collectedKeys.add(key);
    }
  }

  return { prices: collected, merged: mergePriceMaps(existingPrices, collected) };
}
