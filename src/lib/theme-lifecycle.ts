import type { LimitUpPoolItem, MarketSnapshot, ThemeStageLabel, TradingDay } from "./types";

/** 阶段常量统一放在 types.ts，避免模块循环依赖 */
export { THEME_STAGES } from "./types";
export type { ThemeStageLabel } from "./types";

/** 最高板现价相对阶段最高价回撤达到该比例 → 板块自动结束跟踪 */
export const THEME_END_PEAK_DRAWDOWN_RATIO = 0.5;

export type ThemeEndReason = "leader_peak_drawdown_50";

export type ThemeLifecycle = {
  reason: string;
  status: "active" | "ended";
  startDate: string;
  endDate?: string;
  endReason?: ThemeEndReason;
  /** 触发结束时的高标信息（便于展示） */
  leaderAtEnd?: { thscode: string; name: string; peakPrice: number; lastPrice: number };
};

function normalizeReason(r: string | null | undefined): string {
  return (r?.trim() || "未分类").trim();
}

function parseTime(t: string): number {
  if (t === "—" || !t) return 9999;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/** 当日该原因下的最高板（连板数最高，平手按封单、再按涨停时间） */
export function pickHighestBoardLeader(
  items: LimitUpPoolItem[]
): LimitUpPoolItem | null {
  if (items.length === 0) return null;
  return [...items].sort((a, b) => {
    if (b.continue_day_cnt !== a.continue_day_cnt) {
      return b.continue_day_cnt - a.continue_day_cnt;
    }
    if (b.seal_money !== a.seal_money) return b.seal_money - a.seal_money;
    return parseTime(a.limit_up_time) - parseTime(b.limit_up_time);
  })[0];
}

function isLimitUpItem(item: LimitUpPoolItem): boolean {
  return item.limit_up_time !== "—" && item.limit_up_time.length > 0;
}

type PriceSeries = Record<string, Record<string, number>>;

/** 根据每日行情 + 涨停池推算每个交易日标的收盘价（有 stock_daily_prices 时优先使用真实收盘价） */
function buildDailyPrices(snapshot: MarketSnapshot): PriceSeries {
  const series: PriceSeries = {};
  const lastPrice = new Map<string, number>();

  for (const day of snapshot.days) {
    series[day.date] = {};
    const quotes = snapshot.stockPricesByDay?.[day.date] ?? {};
    for (const [code, quote] of Object.entries(quotes)) {
      if (quote.closePrice > 0) {
        series[day.date][code] = quote.closePrice;
        lastPrice.set(code, quote.closePrice);
      }
    }
    const pool = snapshot.limitUpByDay[day.date] ?? [];
    for (const item of pool) {
      if (series[day.date][item.thscode] !== undefined) continue;
      series[day.date][item.thscode] = item.last_price;
      lastPrice.set(item.thscode, item.last_price);
    }
    const extras = snapshot.extraQuotesByDay[day.date] ?? [];
    for (const ex of extras) {
      if (series[day.date][ex.thscode] !== undefined) continue;
      const prev = lastPrice.get(ex.thscode);
      if (prev !== undefined) {
        const next = prev * (1 + ex.price_change_ratio_pct / 100);
        series[day.date][ex.thscode] = next;
        lastPrice.set(ex.thscode, next);
      }
    }
    for (const [code, p] of lastPrice) {
      if (series[day.date][code] === undefined) {
        series[day.date][code] = p;
      }
    }
  }
  return series;
}

function getPrice(series: PriceSeries, date: string, thscode: string): number | null {
  const p = series[date]?.[thscode];
  return p !== undefined && p > 0 ? p : null;
}

/**
 * 按交易日顺序推演各 `limit_up_reason` 的生命周期。
 *
 * **开始跟踪**：该原因首次出现当日涨停（limit-up-pool 内涨停记录）。
 * 一轮结束后若再次点火，会开启**新一轮**跟踪（同 reason 可有多段生命周期）。
 *
 * **结束跟踪**：当前最高板标的现价 ≤ 其在本轮跟踪期内最高价的 50%。
 * 最高价随交易日推进不断更新；最高板换人后对新最高板重新统计最高价。
 */
export function computeThemeLifecycles(snapshot: MarketSnapshot): ThemeLifecycle[] {
  const prices = buildDailyPrices(snapshot);
  /** 当前仍在跟踪中的板块（每 reason 至多一段 active） */
  const activeByReason = new Map<string, ThemeLifecycle>();
  const lifecycles: ThemeLifecycle[] = [];
  const leaderPeak = new Map<string, number>();
  const currentLeader = new Map<string, string>();

  for (const day of snapshot.days) {
    const pool = snapshot.limitUpByDay[day.date] ?? [];
    const reasonBuckets = new Map<string, LimitUpPoolItem[]>();
    for (const item of pool) {
      const reason = normalizeReason(item.limit_up_reason);
      const list = reasonBuckets.get(reason) ?? [];
      list.push(item);
      reasonBuckets.set(reason, list);
    }

    for (const [reason, items] of reasonBuckets) {
      let lc = activeByReason.get(reason);
      if (!lc) {
        const hasIgnition = items.some(isLimitUpItem);
        if (!hasIgnition) continue;
        lc = { reason, status: "active", startDate: day.date };
        activeByReason.set(reason, lc);
        lifecycles.push(lc);
      }

      const trackKey = `${reason}::${lc.startDate}`;

      const leaderItem = pickHighestBoardLeader(items);
      if (leaderItem) {
        currentLeader.set(trackKey, leaderItem.thscode);
      }

      const leaderCode = currentLeader.get(trackKey);
      if (!leaderCode) continue;

      const price = getPrice(prices, day.date, leaderCode);
      if (price === null) continue;

      const key = `${trackKey}::${leaderCode}`;
      const prevPeak = leaderPeak.get(key) ?? price;
      const peak = Math.max(prevPeak, price);
      leaderPeak.set(key, peak);

      if (price <= peak * THEME_END_PEAK_DRAWDOWN_RATIO) {
        lc.status = "ended";
        lc.endDate = day.date;
        lc.endReason = "leader_peak_drawdown_50";
        const name =
          items.find((x) => x.thscode === leaderCode)?.name ??
          leaderItem?.name ??
          leaderCode;
        lc.leaderAtEnd = {
          thscode: leaderCode,
          name,
          peakPrice: peak,
          lastPrice: price,
        };
        activeByReason.delete(reason);
      }
    }
  }

  return lifecycles.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** 跟踪期内第 N 个交易日对应的阶段（超出后固定在最后阶段） */
const STAGE_BY_TRACKING_INDEX: ThemeStageLabel[] = [
  "启动",
  "发酵",
  "发酵",
  "加速",
  "加速",
  "高位分歧1",
  "高位分歧2",
  "高位分歧3",
];

/** 为每个板块生成「日期 → 周期阶段」映射（reason -> date -> stage） */
export function buildThemeStageMap(
  lifecycles: ThemeLifecycle[],
  days: TradingDay[]
): Map<string, Map<string, ThemeStageLabel>> {
  const result = new Map<string, Map<string, ThemeStageLabel>>();
  if (days.length === 0) return result;
  const timelineEnd = days[days.length - 1].date;

  for (const lc of lifecycles) {
    const trackEnd = lc.endDate ?? timelineEnd;
    let index = 0;
    let byDate = result.get(lc.reason);
    for (const day of days) {
      if (day.date < lc.startDate || day.date > trackEnd) continue;
      if (!byDate) {
        byDate = new Map();
        result.set(lc.reason, byDate);
      }
      byDate.set(
        day.date,
        STAGE_BY_TRACKING_INDEX[
          Math.min(index, STAGE_BY_TRACKING_INDEX.length - 1)
        ]
      );
      index += 1;
    }
  }

  return result;
}

export function isThemeTrackedOnDate(
  lc: ThemeLifecycle,
  date: string
): boolean {
  if (date < lc.startDate) return false;
  if (lc.status === "ended" && lc.endDate && date > lc.endDate) return false;
  return true;
}

/** 某日某板块所属的那一段跟踪期（多轮点火时按日期匹配） */
export function findThemeLifecycleOnDate(
  lifecycles: ThemeLifecycle[],
  reason: string,
  date: string
): ThemeLifecycle | undefined {
  return lifecycles.find(
    (lc) => lc.reason === reason && isThemeTrackedOnDate(lc, date)
  );
}

/** 左侧列表：在可见区间内仍有跟踪期的板块 */
export function filterActiveThemesForWindow(
  lifecycles: ThemeLifecycle[],
  windowStart: string,
  windowEnd: string
): Set<string> {
  const names = new Set<string>();
  for (const lc of lifecycles) {
    const trackEnd = lc.endDate ?? windowEnd;
    const trackStart = lc.startDate;
    if (trackEnd < windowStart) continue;
    if (trackStart > windowEnd) continue;
    names.add(lc.reason);
  }
  return names;
}