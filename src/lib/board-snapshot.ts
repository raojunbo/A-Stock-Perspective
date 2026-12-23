import { maxPresetTradingDayCount } from "@/lib/date-range";
import { computeBoardStage, type BoardDailyStat } from "@/lib/fuyao/concept-fusion";
import { isLimitUpPct, limitPctOf } from "@/lib/limit-up-style";
import type {
  BoardMetaSummary,
  BoardRecord,
  BoardRegistry,
  BoardStockRecord,
  LimitUpBoardStyle,
  LimitUpPoolItem,
  MarketSnapshot,
  StockDailyPrice,
  ThemeBoardMap,
  ThemeStageLabel,
  TradingDay,
} from "@/lib/types";

/**
 * 页面渲染快照（纯函数，不读库、不写库、不落盘）：
 * 定时任务只把「板块实例 / 跟踪成员 / 每日行情」写进 Supabase；
 * 连板数、涨停形态、板块日度统计与周期阶段在页面请求时由这三张表现算，
 * 不产出 fusion.json 之类的中间产物。
 */

type PriceMapByDay = Record<string, Record<string, StockDailyPrice>>;

/** A 股两位小数报价，价差在 1 分钱内视为同价 */
const PRICE_EPS = 0.011;

function isStName(name: string): boolean {
  return /ST/i.test(name);
}

/** 当日最低价触及跌停区（用于辨认地天板） */
function touchedLimitDown(quote: StockDailyPrice, isSt: boolean): boolean {
  const prev = quote.prevPrice;
  if (prev <= 0 || quote.lowPrice <= 0) return false;
  const lowPct = ((quote.lowPrice - prev) / prev) * 100;
  return lowPct <= -(limitPctOf(quote.thscode, isSt) - 0.15);
}

/** 历史行没有落库派生字段时的日线兜底：只能辨认一字 / T字 / 地天 / 实体 */
function inferStyleFromOhlc(quote: StockDailyPrice, isSt: boolean): LimitUpBoardStyle {
  if (touchedLimitDown(quote, isSt)) return "floor_to_ceiling";
  const close = quote.closePrice;
  const same = (value: number) => value > 0 && Math.abs(value - close) <= PRICE_EPS;
  if (same(quote.openPrice) && same(quote.highPrice) && same(quote.lowPrice)) {
    return "one_word";
  }
  if (same(quote.openPrice)) return "t_shape";
  return "natural";
}

function continueText(cnt: number): string {
  return cnt > 1 ? `${cnt}连板` : "首板";
}

export type BoardSnapshotInput = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  /** 每日行情：date -> thscode -> 行情（含 OHLC，用于涨停判定与形态推断） */
  stockPricesByDay: PriceMapByDay;
  /** 展示窗口交易日数；更早的交易日仅用于预热连板数与活口 */
  windowSize?: number;
};

const EMPTY_SNAPSHOT: MarketSnapshot = {
  days: [],
  limitUpByDay: {},
  limitDownByDay: {},
  extraQuotesByDay: {},
  themeBoards: {},
};

/**
 * 由板块库 + 跟踪成员 + 每日行情现算渲染快照：
 * - days：最近 windowSize 个有行情的交易日；
 * - 涨停：按涨跌幅阈值判定（连板数 = 向前连续涨停天数）；
 * - 板块日度统计与周期阶段：复用盘后作业同一套规则（computeBoardStage）；
 * - limitUpByDay 的 key 为 boardKey（与板块实例一一对应）。
 */
export function buildSnapshotFromBoardData(input: BoardSnapshotInput): MarketSnapshot {
  const { registry, boardStocks, stockPricesByDay } = input;
  const windowSize = input.windowSize ?? maxPresetTradingDayCount();

  const allDates = Object.keys(stockPricesByDay)
    .filter((date) => Object.keys(stockPricesByDay[date] ?? {}).length > 0)
    .sort();
  if (allDates.length === 0) return EMPTY_SNAPSHOT;

  const nameByCode = new Map<string, string>();
  for (const stock of boardStocks) {
    if (!nameByCode.has(stock.thscode)) nameByCode.set(stock.thscode, stock.name);
  }
  const nameOf = (code: string, quote: StockDailyPrice) =>
    nameByCode.get(code) ?? quote.ticker ?? code;

  // 1 逐日连板数（从最早可用交易日起算，窗口之前的交易日用于预热）
  const limitUpCountByDate = new Map<string, Map<string, number>>();
  let prevCounts = new Map<string, number>();
  for (const date of allDates) {
    const quotes = stockPricesByDay[date] ?? {};
    const counts = new Map<string, number>();
    for (const [code, quote] of Object.entries(quotes)) {
      const isUp = isLimitUpPct(
        quote.priceChangeRatioPct,
        code,
        isStName(nameOf(code, quote))
      );
      if (!isUp) continue;
      counts.set(code, (prevCounts.get(code) ?? 0) + 1);
    }
    limitUpCountByDate.set(date, counts);
    prevCounts = counts;
  }

  // 2 展示窗口
  const windowDates = allDates.slice(-windowSize);
  const windowStart = windowDates[0];
  const windowEnd = windowDates[windowDates.length - 1];
  const days: TradingDay[] = windowDates.map((date) => {
    const first = Object.values(stockPricesByDay[date] ?? {})[0];
    return {
      date,
      dateMs: first?.dateMs ?? Date.parse(`${date}T00:00:00+08:00`),
    };
  });

  const limitUpByDay: Record<string, LimitUpPoolItem[]> = {};
  for (const date of windowDates) limitUpByDay[date] = [];

  const stocksByBoard = new Map<string, BoardStockRecord[]>();
  for (const stock of boardStocks) {
    const list = stocksByBoard.get(stock.boardKey);
    if (list) list.push(stock);
    else stocksByBoard.set(stock.boardKey, [stock]);
  }

  const records = Object.values(registry).filter(
    (record) =>
      record.startDate <= windowEnd && (!record.endDate || record.endDate >= windowStart)
  );

  // 3 板块日度统计 + 周期阶段 + 涨停条目
  const statsByBoard = new Map<string, BoardDailyStat[]>();
  const boardStages: Record<string, Record<string, ThemeStageLabel>> = {};

  for (const record of records) {
    const members = stocksByBoard.get(record.boardKey) ?? [];
    const stats: BoardDailyStat[] = [];
    const stagesByDate: Record<string, ThemeStageLabel> = {};
    const state = {
      divergenceStreak: 0,
      prevStage: undefined as ThemeStageLabel | undefined,
    };
    let prevCodes: Set<string> | null = null;

    for (const date of windowDates) {
      if (date < record.startDate) continue;
      if (record.endDate && date > record.endDate) continue;

      const quotes = stockPricesByDay[date] ?? {};
      const counts = limitUpCountByDate.get(date);
      const codes = new Set<string>();
      const ladder: Record<string, number> = {};
      let firstBoardCount = 0;
      let continuedCount = 0;
      let maxBoard = 0;

      for (const member of members) {
        if (date < member.joinedDate) continue;
        const quote = quotes[member.thscode];
        if (!quote || quote.closePrice <= 0) continue;
        // 优先用落库的涨停派生字段（盘后作业写入），历史行回退按行情回溯
        const stored = quote.continueDayCnt;
        const cnt = stored && stored > 0 ? stored : counts?.get(member.thscode);
        if (!cnt) continue;

        const isSt = isStName(member.name);
        codes.add(member.thscode);
        ladder[cnt] = (ladder[cnt] ?? 0) + 1;
        if (cnt === 1) firstBoardCount += 1;
        else continuedCount += 1;
        if (cnt > maxBoard) maxBoard = cnt;

        limitUpByDay[date].push({
          thscode: member.thscode,
          ticker: member.ticker || member.thscode.split(".")[0],
          name: member.name,
          is_st: isSt,
          is_new: false,
          last_price: quote.closePrice,
          price_change_ratio_pct: quote.priceChangeRatioPct,
          limit_up_time: quote.limitUpTime ?? "",
          limit_up_reason: record.boardKey,
          continue_day_text: continueText(cnt),
          continue_day_cnt: cnt,
          seal_money: quote.sealMoney ?? 0,
          max_seal_money: quote.maxSealMoney ?? 0,
          open_times: quote.openTimes ?? null,
          limit_up_board_style: quote.limitUpStyle ?? inferStyleFromOhlc(quote, isSt),
          intraday_limit_down: touchedLimitDown(quote, isSt),
          price_derived: true,
        });
      }

      const limitUpCount = codes.size;
      const aliveCount = prevCodes
        ? [...codes].filter((code) => prevCodes!.has(code)).length
        : 0;
      const stat: BoardDailyStat = {
        date,
        limitUpCount,
        firstBoardCount,
        continuedCount,
        maxBoard,
        ladder,
        aliveCount,
        // 无炸板池数据，封板率恒为 1（分歧仅由家数/最高板驱动）
        brokeCount: 0,
        sealRate: 1,
      };
      const stage = computeBoardStage(stat, stats[stats.length - 1], state);
      if (stage) {
        stat.stage = stage;
        stagesByDate[date] = stage;
      }
      stats.push(stat);
      prevCodes = codes;
    }

    statsByBoard.set(record.boardKey, stats);
    boardStages[record.boardKey] = stagesByDate;
  }

  // 4 板块汇总与排序（与盘后作业同口径：最新家数 → 最高板 → 最近成组日 → 创建日 → 名称）
  const metaEntries: BoardMetaSummary[] = records.map((record) => {
    const stats = statsByBoard.get(record.boardKey) ?? [];
    const latest = stats.find((stat) => stat.date === windowEnd);
    const peakCount = stats.reduce((max, stat) => Math.max(max, stat.limitUpCount), 0);
    return {
      boardKey: record.boardKey,
      name: record.name,
      startDate: record.startDate,
      endDate: record.endDate,
      rank: 0,
      latestCount: latest?.limitUpCount ?? 0,
      latestMaxBoard: latest?.maxBoard ?? 0,
      latestAliveCount: latest?.aliveCount ?? 0,
      latestSealRate: latest?.sealRate ?? 1,
      latestStage: latest?.stage,
      peakCount,
    };
  });
  metaEntries.sort((a, b) => {
    if (b.latestCount !== a.latestCount) return b.latestCount - a.latestCount;
    if (b.latestMaxBoard !== a.latestMaxBoard) return b.latestMaxBoard - a.latestMaxBoard;
    const lastGrouped = (record: BoardRecord) => record.groupedDates.at(-1) ?? "";
    const aLastGrouped = lastGrouped(registry[a.boardKey]);
    const bLastGrouped = lastGrouped(registry[b.boardKey]);
    if (aLastGrouped !== bLastGrouped) return bLastGrouped.localeCompare(aLastGrouped);
    if (a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });

  const boardOrder: string[] = [];
  const boardMeta: Record<string, BoardMetaSummary> = {};
  const themeBoards: ThemeBoardMap = {};
  metaEntries.forEach((entry, rank) => {
    boardOrder.push(entry.boardKey);
    boardMeta[entry.boardKey] = { ...entry, rank };
    themeBoards[entry.boardKey] = [entry.boardKey];
  });

  return {
    days,
    limitUpByDay,
    limitDownByDay: {},
    extraQuotesByDay: {},
    themeBoards,
    boardOrder,
    boardMeta,
    boardStages,
  };
}
