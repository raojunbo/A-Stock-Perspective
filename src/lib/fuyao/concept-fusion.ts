import { isActiveLimitUpItem } from "@/lib/limit-up-style";
import { computeThemeLifecycles, type ThemeLifecycle } from "@/lib/theme-lifecycle";
import type {
  BoardMetaSummary,
  BoardRecord,
  BoardRegistry,
  BoardStockRecord,
  LimitDownPoolItem,
  LimitUpPoolItem,
  MarketSnapshot,
  NarrativeTokenStat,
  StockDailyPrice,
  ThemeBoardMap,
  ThemeStageLabel,
  TradingDay,
} from "@/lib/types";

/**
 * 概念融合（纯函数，不直接 IO，全程确定性规则，无 AI 语义分析）：
 * - 板块来源：当日涨停原因拆词聚类（≥4 家成组），一 token 一板块（不做任何语义归并）；
 *   板块成员 = 当日涨停原因含该分词的个股（一股多分词多归属，家数按股票去重）。
 * - 板块库：成组的分词按「同名 + 轮次」实例化为板块实例（boardKey = `${name}@${startDate}`），
 *   启动日自首次成组日向前回看该分词首次有效涨停日（最多 START_BACKFILL_TRADING_DAYS 个交易日），
 *   合并已有 registry（已有实例一律保留，旧口径实例原地前移 startDate），按龙头回撤 50% 结束跟踪。
 * - 验证层：板块实例区间内计算涨停梯队、最高板、活口、封板率 → 数据驱动周期阶段。
 * - 分词台账：逐日全部 token 统计（含噪声过滤 / 未达阈值），由 market-data 落盘供分词优化回溯。
 */

export const MIN_NARRATIVE_STOCKS = 4; // 分词至少覆盖 4 家涨停才成组（过滤独立个股利好）

/** 板块启动日相对首次成组日最多向前回看的交易日数（约一周，覆盖周末/单日断档） */
export const START_BACKFILL_TRADING_DAYS = 5;

/** 板块活跃度的「近期」口径：最新交易日及之前 4 个交易日 */
export const RECENT_BOARD_DAYS = 5;

/** 非题材分词（交易属性 / 事件驱动 / 指数类），不参与板块归属 */
export const NOISE_CONCEPT_RE =
  /融资融券|转融通|沪股通|深股通|港股通|MSCI|富时罗素|标普|道琼斯|同花顺全A|全A|减持新规|预增|预减|扭亏|高送转|送转|摘帽|ST|次新|破净|百元股|低价股|高价股|回购|增持|减持|股权激励|定增|增发|配股|可转债|国企改革|央企|中字头/;

/** 涨停原因中的事件类 token（独立个股利好，不构成叙事） */
const EVENT_REASON_RE =
  /业绩|预增|预减|扭亏|中报|三季报|年报|季报|股权激励|回购|增持|减持|定增|增发|可转债|配股|高送转|送转|摘帽|ST|次新|股份转让|控制权变更|易主|中标|合同|订单|签约|回购注销/;

/** 引号类名称炒作（如 “羊”字辈、“华”字辈） */
const QUOTE_HYPE_RE = /^[“"'‘].*[”"'’]字辈$/;

export type FusionPools = {
  limitUp: LimitUpPoolItem[];
  limitDown: LimitDownPoolItem[];
  extra: LimitDownPoolItem[];
};

/** 涨停原因拆词：全角＋转半角，按 + 拆分，保留长度 ≥ 2 的 token */
export function tokenizeReason(reason: string | null | undefined): string[] {
  const text = (reason ?? "").replace(/＋/g, "+");
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of text.split("+")) {
    const token = raw.trim();
    if (token.length < 2 || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

export function isNoiseReasonToken(token: string): boolean {
  return NOISE_CONCEPT_RE.test(token) || EVENT_REASON_RE.test(token) || QUOTE_HYPE_RE.test(token);
}

/**
 * 单个交易日的分词台账：聚合当日全部 token（不预先过滤噪声，只标记状态）。
 * grouped = 成组进主表（≥4 家且非噪声）；below = 非噪声但未达阈值；noise = 被噪声/事件词表过滤。
 */
function buildDailyNarratives(pools: FusionPools): NarrativeTokenStat[] {
  const stocksByToken = new Map<string, Map<string, { thscode: string; name: string }>>();
  for (const item of pools.limitUp) {
    if (!isActiveLimitUpItem(item)) continue;
    for (const token of tokenizeReason(item.limit_up_reason)) {
      let stocks = stocksByToken.get(token);
      if (!stocks) {
        stocks = new Map();
        stocksByToken.set(token, stocks);
      }
      if (!stocks.has(item.thscode)) {
        stocks.set(item.thscode, { thscode: item.thscode, name: item.name });
      }
    }
  }

  const tokens: NarrativeTokenStat[] = [];
  for (const [name, stocks] of stocksByToken) {
    const noise = isNoiseReasonToken(name);
    tokens.push({
      name,
      count: stocks.size,
      status: noise ? "noise" : stocks.size >= MIN_NARRATIVE_STOCKS ? "grouped" : "below",
      stocks: [...stocks.values()],
    });
  }
  tokens.sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-Hans-CN")
  );
  return tokens;
}

/** 板块成员判定：当日原因拆词后包含板块名（token）；一股多分词可归属多个板块 */
function isBoardMember(item: LimitUpPoolItem, boardName: string): boolean {
  return tokenizeReason(item.limit_up_reason).includes(boardName);
}

export type BoardDailyStat = {
  date: string;
  /** 板块内有效涨停家数（当日原因含该分词的股票） */
  limitUpCount: number;
  firstBoardCount: number;
  continuedCount: number;
  maxBoard: number;
  /** 连板梯队：{ "1": 10, "2": 3, ... } */
  ladder: Record<string, number>;
  /** 活口：今日涨停且昨日也在该板块涨停 */
  aliveCount: number;
  brokeCount: number;
  /** 封板率 = limitUpCount / (limitUpCount + brokeCount) */
  sealRate: number;
  stage?: ThemeStageLabel;
};

/**
 * 数据驱动的板块周期阶段：
 * 前一日无涨停 → 启动；家数/最高板下降或封板率 < 0.6 → 高位分歧1/2/3；
 * 最高板上升或家数 ≥ 前日 1.3 倍 → 加速；家数上升 → 发酵；
 * 家数/最高板持平：前一日分歧 → 发酵（修复），否则沿用前一日阶段。
 * 注：炸板池无涨停原因字段，brokeCount 恒 0、封板率恒 1（数据源限制），分歧仅由家数/最高板驱动。
 */
export function computeBoardStage(
  stat: BoardDailyStat,
  prev: BoardDailyStat | undefined,
  state: { divergenceStreak: number; prevStage?: ThemeStageLabel }
): ThemeStageLabel | undefined {
  if (stat.limitUpCount === 0) {
    state.divergenceStreak = 0;
    state.prevStage = undefined;
    return undefined;
  }
  let stage: ThemeStageLabel;
  if (!prev || prev.limitUpCount === 0) {
    state.divergenceStreak = 0;
    stage = "启动";
  } else {
    const countDown = stat.limitUpCount < prev.limitUpCount;
    const countUp = stat.limitUpCount > prev.limitUpCount;
    const boardDown = stat.maxBoard < prev.maxBoard;
    const boardUp = stat.maxBoard > prev.maxBoard;
    if (countDown || boardDown || stat.sealRate < 0.6) {
      state.divergenceStreak += 1;
      if (boardDown && stat.aliveCount <= 1) {
        state.divergenceStreak = Math.max(state.divergenceStreak, 3);
      }
      stage =
        state.divergenceStreak <= 1
          ? "高位分歧1"
          : state.divergenceStreak === 2
            ? "高位分歧2"
            : "高位分歧3";
    } else {
      state.divergenceStreak = 0;
      if (boardUp || stat.limitUpCount >= prev.limitUpCount * 1.3) {
        stage = "加速";
      } else if (countUp) {
        stage = "发酵";
      } else if (state.prevStage?.startsWith("高位分歧")) {
        stage = "发酵";
      } else {
        stage = state.prevStage ?? "发酵";
      }
    }
  }
  state.prevStage = stage;
  return stage;
}

type BoardActivity = {
  /** 0 = 今日有涨停；1 = 今日没有但近期有涨停；2 = 近期都没有涨停 */
  tier: 0 | 1 | 2;
  /** 近 RECENT_BOARD_DAYS 个交易日累计涨停家数（含不足 4 家未成组的日子） */
  recentCount: number;
  /** 近 RECENT_BOARD_DAYS 个交易日的最高连板 */
  recentMaxBoard: number;
  /** 最后一天有涨停的日期；统计期内从未有涨停时取最后成组日 */
  lastActiveDate: string;
};

/**
 * 板块基础排序（原地排序），按活跃度分三档：
 * 1. 今日有涨停：最高连板 → 今日涨停家数 → 活口 → 近期累计涨停家数；
 * 2. 今日没有但近期有涨停：近期累计涨停家数 → 近期最高连板 → 最后一天有涨停的日期；
 * 3. 近期都没有涨停：最后一天有涨停的日期，新的在前。
 * 以上都相同时依次比较成组日（进入视野的日期，新的在前）和名称。
 */
export function sortBoardMetaEntries(
  entries: BoardMetaSummary[],
  context: {
    /** 交易日（升序），最后一个视为「今日」 */
    days: string[];
    statsByBoard: Map<string, BoardDailyStat[]>;
    registry: BoardRegistry;
  }
): void {
  const recentDates = new Set(context.days.slice(-RECENT_BOARD_DAYS));
  const decorated = entries.map((entry) => {
    let recentCount = 0;
    let recentMaxBoard = 0;
    let lastActiveDate = "";
    // 每日统计按日期升序，最后一个有涨停的日子即最后活跃日
    for (const stat of context.statsByBoard.get(entry.boardKey) ?? []) {
      if (stat.limitUpCount <= 0) continue;
      lastActiveDate = stat.date;
      if (!recentDates.has(stat.date)) continue;
      recentCount += stat.limitUpCount;
      recentMaxBoard = Math.max(recentMaxBoard, stat.maxBoard);
    }
    const activity: BoardActivity = {
      tier: entry.latestCount > 0 ? 0 : recentCount > 0 ? 1 : 2,
      recentCount,
      recentMaxBoard,
      lastActiveDate:
        lastActiveDate || context.registry[entry.boardKey]?.groupedDates.at(-1) || "",
    };
    return { entry, activity };
  });

  decorated.sort((left, right) => {
    const a = left.activity;
    const b = right.activity;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier === 0) {
      if (left.entry.latestMaxBoard !== right.entry.latestMaxBoard) {
        return right.entry.latestMaxBoard - left.entry.latestMaxBoard;
      }
      if (left.entry.latestCount !== right.entry.latestCount) {
        return right.entry.latestCount - left.entry.latestCount;
      }
      if (left.entry.latestAliveCount !== right.entry.latestAliveCount) {
        return right.entry.latestAliveCount - left.entry.latestAliveCount;
      }
      if (a.recentCount !== b.recentCount) return b.recentCount - a.recentCount;
    } else {
      if (a.tier === 1) {
        if (a.recentCount !== b.recentCount) return b.recentCount - a.recentCount;
        if (a.recentMaxBoard !== b.recentMaxBoard) {
          return b.recentMaxBoard - a.recentMaxBoard;
        }
      }
      if (a.lastActiveDate !== b.lastActiveDate) {
        return b.lastActiveDate.localeCompare(a.lastActiveDate);
      }
    }
    if (left.entry.groupedDate !== right.entry.groupedDate) {
      return right.entry.groupedDate.localeCompare(left.entry.groupedDate);
    }
    return left.entry.name.localeCompare(right.entry.name, "zh-Hans-CN");
  });
  decorated.forEach((item, index) => {
    entries[index] = item.entry;
  });
}

type LifecycleCandidate = {
  name: string;
  /** 启动日：首次成组日向前回看窗口内，该分词首次出现有效涨停的日期 */
  startDate: string;
  /** 首次成组日（旧口径的 startDate，用于识别并迁移旧板块实例） */
  firstGroupedDate: string;
  endDate: string | null;
  groupedDates: string[];
};

/** 用临时快照（涨停池按分词归属 + 真实每日行情）推演各分词的生命周期段 */
function buildLifecycleCandidates(
  days: TradingDay[],
  poolsByDay: FusionPools[],
  ledgerByDay: Record<string, NarrativeTokenStat[]>,
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>
): LifecycleCandidate[] {
  const tokenLimitUpByDay: Record<string, LimitUpPoolItem[]> = {};
  days.forEach((day, index) => {
    const seen = new Set<string>();
    const items: LimitUpPoolItem[] = [];
    for (const item of poolsByDay[index].limitUp) {
      if (!isActiveLimitUpItem(item)) continue;
      for (const token of tokenizeReason(item.limit_up_reason)) {
        const key = `${token}|${item.thscode}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ ...item, limit_up_reason: token });
      }
    }
    tokenLimitUpByDay[day.date] = items;
  });

  const tempSnapshot: MarketSnapshot = {
    days,
    limitUpByDay: tokenLimitUpByDay,
    limitDownByDay: {},
    extraQuotesByDay: {},
    themeBoards: {},
    stockPricesByDay,
  };
  const lifecycles: ThemeLifecycle[] = computeThemeLifecycles(tempSnapshot);
  const latestDate = days[days.length - 1].date;
  const dayIndexByDate = new Map<string, number>();
  days.forEach((day, index) => dayIndexByDate.set(day.date, index));

  const candidates: LifecycleCandidate[] = [];
  for (const lc of lifecycles) {
    const end = lc.endDate ?? latestDate;
    const groupedDates: string[] = [];
    for (const day of days) {
      if (day.date < lc.startDate || day.date > end) continue;
      const tokens = ledgerByDay[day.date] ?? [];
      if (tokens.some((token) => token.name === lc.reason && token.status === "grouped")) {
        groupedDates.push(day.date);
      }
    }
    if (groupedDates.length === 0) continue;
    const firstGroupedDate = groupedDates[0];
    const firstGroupedIndex = dayIndexByDate.get(firstGroupedDate) ?? 0;
    // 启动日向前回看：成组日之前该分词已有个股涨停的日子也算板块起点（不跨生命周期轮次、不越出当前窗口）
    const lookbackStartDate =
      days[Math.max(0, firstGroupedIndex - START_BACKFILL_TRADING_DAYS)]?.date ??
      firstGroupedDate;
    let startDate = firstGroupedDate;
    for (let index = 0; index <= firstGroupedIndex; index += 1) {
      const day = days[index];
      if (day.date < lc.startDate || day.date < lookbackStartDate) continue;
      const activeItems = tokenLimitUpByDay[day.date] ?? [];
      if (activeItems.some((item) => item.limit_up_reason === lc.reason)) {
        startDate = day.date;
        break;
      }
    }
    candidates.push({
      name: lc.reason,
      startDate,
      firstGroupedDate,
      endDate: lc.endDate ?? null,
      groupedDates,
    });
  }
  candidates.sort(
    (a, b) => a.name.localeCompare(b.name, "zh-Hans-CN") || a.startDate.localeCompare(b.startDate)
  );
  return candidates;
}

function unionSortedDates(a: string[], b: string[]): string[] {
  return [...new Set([...a, ...b])].sort();
}

function sameDates(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * 合并已有板块库与当前窗口候选实例：
 * - 已有实例一律保留，不删除；
 * - 同名 + 同 start_date → 复用原 boardKey，更新 groupedDates（并集）与 endDate；
 * - 同名且旧实例 start_date 落在 [candidate.startDate, candidate.firstGroupedDate] → 视为旧口径实例，
 *   复用原 boardKey 并把 start_date 前移到新启动日（不迁移用户对 boardKey 的引用）；
 * - 已有实例 start_date < windowStart 且 end_date 为 null → 视为窗口前延续，复用原 boardKey；
 * - 其余候选 → 新建实例（boardKey = `${name}@${startDate}`）。
 */
function mergeBoardRegistry(input: {
  existing: BoardRegistry;
  candidates: LifecycleCandidate[];
  windowStart: string;
  now: string;
}): BoardRegistry {
  const { existing, candidates, windowStart, now } = input;
  const merged: BoardRegistry = {};
  for (const [key, record] of Object.entries(existing)) {
    merged[key] = { ...record, groupedDates: [...record.groupedDates] };
  }
  const matchedExisting = new Set<string>();
  const byName = new Map<string, BoardRecord[]>();
  for (const record of Object.values(merged)) {
    const list = byName.get(record.name) ?? [];
    list.push(record);
    byName.set(record.name, list);
  }

  for (const candidate of candidates) {
    const existingForName = byName.get(candidate.name) ?? [];
    const exact = existingForName.find(
      (record) => record.startDate === candidate.startDate
    );
    if (exact) {
      matchedExisting.add(exact.boardKey);
      const groupedDates = unionSortedDates(exact.groupedDates, candidate.groupedDates);
      const endDate = candidate.endDate ?? exact.endDate;
      const changed =
        !sameDates(groupedDates, exact.groupedDates) || endDate !== exact.endDate;
      merged[exact.boardKey] = {
        ...exact,
        groupedDates,
        endDate,
        updatedAt: changed ? now : exact.updatedAt,
      };
      continue;
    }

    // 旧口径实例迁移：旧实例 startDate 为首次成组日，落在新启动日区间内则复用原 boardKey，仅前移 startDate
    const legacy = existingForName.find(
      (record) =>
        !matchedExisting.has(record.boardKey) &&
        record.startDate >= candidate.startDate &&
        record.startDate <= candidate.firstGroupedDate
    );
    if (legacy) {
      matchedExisting.add(legacy.boardKey);
      const startDate =
        candidate.startDate < legacy.startDate ? candidate.startDate : legacy.startDate;
      const groupedDates = unionSortedDates(legacy.groupedDates, candidate.groupedDates);
      const endDate = candidate.endDate ?? legacy.endDate;
      const changed =
        startDate !== legacy.startDate ||
        !sameDates(groupedDates, legacy.groupedDates) ||
        endDate !== legacy.endDate;
      merged[legacy.boardKey] = {
        ...legacy,
        startDate,
        groupedDates,
        endDate,
        updatedAt: changed ? now : legacy.updatedAt,
      };
      continue;
    }

    const continuation = existingForName.find(
      (record) =>
        record.startDate < windowStart &&
        record.endDate === null &&
        !matchedExisting.has(record.boardKey)
    );
    if (continuation) {
      matchedExisting.add(continuation.boardKey);
      const groupedDates = unionSortedDates(continuation.groupedDates, candidate.groupedDates);
      const endDate = candidate.endDate ?? continuation.endDate;
      const changed =
        !sameDates(groupedDates, continuation.groupedDates) ||
        endDate !== continuation.endDate;
      merged[continuation.boardKey] = {
        ...continuation,
        groupedDates,
        endDate,
        updatedAt: changed ? now : continuation.updatedAt,
      };
      continue;
    }

    const boardKey = `${candidate.name}@${candidate.startDate}`;
    if (merged[boardKey]) continue;
    merged[boardKey] = {
      boardKey,
      name: candidate.name,
      startDate: candidate.startDate,
      endDate: candidate.endDate,
      groupedDates: candidate.groupedDates,
      createdAt: now,
      updatedAt: now,
    };
  }

  return merged;
}

export type ConceptFusionResult = {
  limitUpByDay: Record<string, LimitUpPoolItem[]>;
  themeBoards: ThemeBoardMap;
  boardOrder: string[];
  boardMeta: Record<string, BoardMetaSummary>;
  boardStages: Record<string, Record<string, ThemeStageLabel>>;
  /** 合并后的板块库（全部实例，含历史） */
  boardRegistry: BoardRegistry;
  /** 板块实例下的跟踪股票池（入池后永久保留） */
  boardStocks: BoardStockRecord[];
  /** 逐日分词台账（全部 token 含噪声/未达阈值），由调用方落盘，不进 fusion.json */
  ledgerByDay: Record<string, NarrativeTokenStat[]>;
};

/**
 * 融合主流程：
 * 1. 逐日分词台账（grouped 即聚类组）
 * 2. 分词生命周期 + 合并已有板块库 → 板块实例（boardKey）
 * 3. 每个实例区间内回溯计算日度统计与周期阶段
 * 4. 实例成员写入 limitUpByDay（boardKey 写入 limit_up_reason，多归属）+ boardStocks 入池
 * 5. themeBoards / boardMeta / boardStages 产出
 */
export function buildConceptFusion(input: {
  days: TradingDay[];
  poolsByDay: FusionPools[];
  registry?: BoardRegistry;
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
  now?: string;
}): ConceptFusionResult {
  const { days, poolsByDay } = input;
  if (days.length === 0 || poolsByDay.length === 0) {
    throw new Error("概念融合输入为空");
  }
  const latestDate = days[days.length - 1].date;
  const windowStart = days[0].date;
  const now = input.now ?? new Date().toISOString();

  // 1 逐日分词台账
  const ledgerByDay: Record<string, NarrativeTokenStat[]> = {};
  days.forEach((day, index) => {
    ledgerByDay[day.date] = buildDailyNarratives(poolsByDay[index]);
  });

  // 2 生命周期候选 + 合并已有板块库
  const candidates = buildLifecycleCandidates(
    days,
    poolsByDay,
    ledgerByDay,
    input.stockPricesByDay
  );
  const boardRegistry = mergeBoardRegistry({
    existing: input.registry ?? {},
    candidates,
    windowStart,
    now,
  });

  // 当前窗口内可见的板块实例（与窗口有交集，含跟踪中与窗口内结束的实例）
  const windowInstances = Object.values(boardRegistry).filter((record) => {
    if (record.startDate > latestDate) return false;
    if (record.endDate && record.endDate < windowStart) return false;
    return true;
  });

  // 板块在某一日的成员集合（当日原因拆词含板块名）
  const membersOf = (dayIndex: number, boardName: string): LimitUpPoolItem[] =>
    poolsByDay[dayIndex].limitUp.filter((item) => isBoardMember(item, boardName));

  const inSpan = (record: BoardRecord, date: string): boolean => {
    if (date < record.startDate) return false;
    if (record.endDate && date > record.endDate) return false;
    return true;
  };

  // 3 板块实例日度统计 + 周期阶段
  const statsByBoard = new Map<string, BoardDailyStat[]>();
  const boardStages: Record<string, Record<string, ThemeStageLabel>> = {};
  const boardStocks: BoardStockRecord[] = [];
  const boardStocksSeen = new Set<string>();

  for (const record of windowInstances) {
    const stats: BoardDailyStat[] = [];
    const stagesByDate: Record<string, ThemeStageLabel> = {};
    const state = { divergenceStreak: 0, prevStage: undefined as ThemeStageLabel | undefined };
    let prevCodes: Set<string> | null = null;
    days.forEach((day, index) => {
      if (!inSpan(record, day.date)) return;
      const members = membersOf(index, record.name);
      const active = members.filter((item) => isActiveLimitUpItem(item));
      const codes = new Set(active.map((item) => item.thscode));
      // 炸板池条目无涨停原因字段，无法按分词归属（数据源限制，恒 0）
      const brokeCount = 0;

      const ladder: Record<string, number> = {};
      let firstBoardCount = 0;
      let continuedCount = 0;
      let maxBoard = 0;
      for (const item of active) {
        const cnt = item.continue_day_cnt > 0 ? item.continue_day_cnt : 1;
        ladder[cnt] = (ladder[cnt] ?? 0) + 1;
        if (cnt === 1) firstBoardCount += 1;
        else continuedCount += 1;
        maxBoard = Math.max(maxBoard, cnt);

        const stockKey = `${record.boardKey}|${item.thscode}`;
        if (!boardStocksSeen.has(stockKey)) {
          boardStocksSeen.add(stockKey);
          boardStocks.push({
            boardKey: record.boardKey,
            thscode: item.thscode,
            name: item.name,
            ticker: item.ticker || item.thscode.split(".")[0],
            joinedDate: day.date,
          });
        }
      }
      const limitUpCount = active.length;
      const aliveCount = prevCodes
        ? [...codes].filter((code) => prevCodes!.has(code)).length
        : 0;
      const sealRate =
        limitUpCount + brokeCount === 0
          ? 1
          : limitUpCount / (limitUpCount + brokeCount);

      const stat: BoardDailyStat = {
        date: day.date,
        limitUpCount,
        firstBoardCount,
        continuedCount,
        maxBoard,
        ladder,
        aliveCount,
        brokeCount,
        sealRate,
      };
      const prev = stats[stats.length - 1];
      const stage = computeBoardStage(stat, prev, state);
      if (stage) {
        stat.stage = stage;
        stagesByDate[day.date] = stage;
      }
      stats.push(stat);
      prevCodes = codes;
    });
    statsByBoard.set(record.boardKey, stats);
    boardStages[record.boardKey] = stagesByDate;
  }

  // 4 板块成员写入 limitUpByDay（同一只股票可归属多个板块；boardKey 写入 limit_up_reason）
  const limitUpByDay: Record<string, LimitUpPoolItem[]> = {};
  days.forEach((day, index) => {
    const items: LimitUpPoolItem[] = [];
    for (const record of windowInstances) {
      if (!inSpan(record, day.date)) continue;
      for (const item of membersOf(index, record.name)) {
        items.push({ ...item, limit_up_reason: record.boardKey });
      }
    }
    limitUpByDay[day.date] = items;
  });

  // 5 板块汇总与排序（按活跃度分档，规则见 sortBoardMetaEntries）
  const metaEntries: BoardMetaSummary[] = windowInstances.map((record) => {
    const stats = statsByBoard.get(record.boardKey) ?? [];
    const latest = stats.find((stat) => stat.date === latestDate);
    const peakCount = stats.reduce((max, stat) => Math.max(max, stat.limitUpCount), 0);
    return {
      boardKey: record.boardKey,
      name: record.name,
      startDate: record.startDate,
      groupedDate: record.groupedDates[0] ?? record.startDate,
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
  sortBoardMetaEntries(metaEntries, {
    days: days.map((day) => day.date),
    statsByBoard,
    registry: boardRegistry,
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
    limitUpByDay,
    themeBoards,
    boardOrder,
    boardMeta,
    boardStages,
    boardRegistry,
    boardStocks,
    ledgerByDay,
  };
}
