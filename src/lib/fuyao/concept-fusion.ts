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
 *   启动日自首次成组日向前回看「板块成员个股」首次有效涨停日（最多 START_BACKFILL_TRADING_DAYS 个交易日），
 *   成员入池日同样按成员个股在板块存续期内的最早有效涨停日回填（含成组前涨停），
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
  /** 当日锚定高度：锚点个股当日连板数（未涨停 0）；未标记时缺省取 maxBoard */
  anchorHeight?: number;
  /** 连板梯队：{ "1": 10, "2": 3, ... } */
  ladder: Record<string, number>;
  /** 活口：今日涨停且昨日也在该板块涨停 */
  aliveCount: number;
  brokeCount: number;
  /** 封板率 = limitUpCount / (limitUpCount + brokeCount) */
  sealRate: number;
};

/** 高潮确认门槛：锚定高度抬升且达到该板数 → 高潮 */
export const CLIMAX_MIN_BOARD = 4;
/** 锚定高度回落到本轮峰值该比例及以下（向下取整）→ 直接判退潮 */
export const PEAK_COLLAPSE_RATIO = 0.5;
/** 到过高位后锚定高度连续回落达到该天数 → 退潮 */
export const FALL_STREAK_LIMIT = 2;

export type BoardStageState = {
  /** 本轮锚定高度峰值（最高连板数） */
  peakMaxBoard: number;
  /** 本轮是否到过高位（出现过「高潮」） */
  highReached: boolean;
  /** 锚定高度连续回落/断板天数 */
  fallStreak: number;
  prevStage?: ThemeStageLabel;
  /** 本轮经历交易日数（含当日，自 startDate 起） */
  cycleDays: number;
};

export function createBoardStageState(): BoardStageState {
  return {
    peakMaxBoard: 0,
    highReached: false,
    fallStreak: 0,
    prevStage: undefined,
    cycleDays: 0,
  };
}

/** 锚定高度：优先取锚点个股当日连板数，未标记时取板块当日最高板 */
function statHeight(stat: BoardDailyStat | undefined): number {
  if (!stat) return 0;
  return stat.anchorHeight ?? stat.maxBoard;
}

/**
 * 以板块龙头连板高度为锚的周期阶段（5 档）：
 * - 0 家涨停 / 生命周期结束日 / 锚点断板且未到高位 → 退潮；
 * - 锚点高度抬升：< 高潮门槛 → 发酵，≥ 高潮门槛 → 高潮（首次高潮即「到过高位」）；
 * - 到过高位后回落/断板：首日 → 分歧，连续回落 ≥ 2 日或高度腰斩 → 退潮；
 * - 高度持平：分歧后走平 → 发酵（修复），否则沿用前一阶段（高潮延续等）；
 * - 本轮首个活跃日 / 断板后重新涨停 → 启动；峰值与高位标记断板不清零。
 * 注：涨停家数不参与幅度判定，仅用 limitUpCount === 0 判断当日板块无涨停。
 */
export function computeBoardStage(
  stat: BoardDailyStat,
  prev: BoardDailyStat | undefined,
  state: BoardStageState,
  options?: { ended?: boolean; restart?: boolean }
): ThemeStageLabel {
  if (options?.restart) {
    // 锚点个股首次涨停日：高度口径切换为锚点个股，重置高度状态（cycleDays 继续累计）
    state.peakMaxBoard = 0;
    state.highReached = false;
    state.fallStreak = 0;
    state.prevStage = undefined;
  }
  const height = statHeight(stat);
  const prevHeight = statHeight(prev);
  let stage: ThemeStageLabel;
  if (stat.limitUpCount === 0 || options?.ended) {
    stage = "退潮";
    state.fallStreak += 1;
  } else if (height === 0) {
    // 锚点个股断板，板块仍有其他涨停
    state.fallStreak += 1;
    stage = state.highReached
      ? state.fallStreak >= FALL_STREAK_LIMIT
        ? "退潮"
        : "分歧"
      : "退潮";
  } else if (options?.restart || !prev || prevHeight === 0) {
    // 本轮首个活跃日 / 锚点切换日 / 断板后重新涨停
    stage = "启动";
    state.fallStreak = 0;
  } else if (height > prevHeight) {
    state.fallStreak = 0;
    stage = height >= CLIMAX_MIN_BOARD ? "高潮" : "发酵";
  } else if (height < prevHeight) {
    state.fallStreak += 1;
    if (!state.highReached) {
      stage = height <= 1 ? "退潮" : "发酵";
    } else {
      const collapsed =
        height <= Math.floor(state.peakMaxBoard * PEAK_COLLAPSE_RATIO);
      stage =
        state.fallStreak >= FALL_STREAK_LIMIT || collapsed ? "退潮" : "分歧";
    }
  } else {
    // 高度持平
    state.fallStreak = 0;
    if (state.prevStage === "分歧") stage = "发酵";
    else stage = state.prevStage ?? "发酵";
  }
  state.prevStage = stage;
  state.cycleDays += 1;
  state.peakMaxBoard = Math.max(state.peakMaxBoard, height);
  if (stage === "高潮") state.highReached = true;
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
  /** 启动日：首次成组日向前回看窗口内，板块成员个股首次出现有效涨停的日期 */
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
    const endIndex = dayIndexByDate.get(end) ?? days.length - 1;
    // 板块成员 = 本轮存续期内涨停原因含该分词的个股
    const memberCodes = new Set<string>();
    for (let index = 0; index <= endIndex; index += 1) {
      const date = days[index].date;
      if (date < lc.startDate || date > end) continue;
      for (const item of tokenLimitUpByDay[date] ?? []) {
        if (item.limit_up_reason === lc.reason) memberCodes.add(item.thscode);
      }
    }
    // 同分词上一轮结束日：回看不跨上一轮，避免把上一轮成员的涨停算进本轮
    let prevEndDate: string | undefined;
    for (const other of lifecycles) {
      if (other.reason !== lc.reason || other.startDate >= lc.startDate) continue;
      if (other.endDate && (!prevEndDate || other.endDate > prevEndDate)) {
        prevEndDate = other.endDate;
      }
    }
    // 启动日按成员个股向前回看：成组日前（最多 START_BACKFILL_TRADING_DAYS 个交易日）成员个股出现过有效涨停的最早日期
    let startDate = firstGroupedDate;
    const lookbackStartIndex = Math.max(
      0,
      firstGroupedIndex - START_BACKFILL_TRADING_DAYS
    );
    for (let index = lookbackStartIndex; index <= firstGroupedIndex; index += 1) {
      const day = days[index];
      if (prevEndDate && day.date <= prevEndDate) continue;
      const hitMember = poolsByDay[index].limitUp.some(
        (item) => isActiveLimitUpItem(item) && memberCodes.has(item.thscode)
      );
      if (hitMember) {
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
 * 3. 每个实例区间内回溯计算日度统计
 * 4. 实例成员写入 limitUpByDay（boardKey 写入 limit_up_reason，多归属）+ boardStocks 入池
 * 5. themeBoards / boardMeta 产出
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

  // 每日有效涨停个股（不限涨停原因）：成员回填入池日与日度统计均按成员个股口径
  const activeLimitUpByDay: Map<string, LimitUpPoolItem>[] = days.map((_, index) => {
    const map = new Map<string, LimitUpPoolItem>();
    for (const item of poolsByDay[index].limitUp) {
      if (isActiveLimitUpItem(item)) map.set(item.thscode, item);
    }
    return map;
  });

  // 3 板块实例日度统计
  const statsByBoard = new Map<string, BoardDailyStat[]>();
  const boardStocks: BoardStockRecord[] = [];
  const boardStocksSeen = new Set<string>();
  /** 每个板块实例的成员入池日（含成组前回填）：boardKey → thscode → joinedDate */
  const memberJoinedByBoard = new Map<string, Map<string, string>>();

  for (const record of windowInstances) {
    const spanIndices: number[] = [];
    const memberBase = new Map<string, LimitUpPoolItem>();
    days.forEach((day, index) => {
      if (!inSpan(record, day.date)) return;
      spanIndices.push(index);
      for (const item of membersOf(index, record.name)) {
        if (isActiveLimitUpItem(item) && !memberBase.has(item.thscode)) {
          memberBase.set(item.thscode, item);
        }
      }
    });

    // 入池日 = 成员在存续期内的最早有效涨停日（不限涨停原因），把成组前涨停一并回填显示
    const joinedByCode = new Map<string, string>();
    for (const index of spanIndices) {
      const date = days[index].date;
      const activeMap = activeLimitUpByDay[index];
      for (const code of memberBase.keys()) {
        if (joinedByCode.has(code)) continue;
        if (activeMap.has(code)) joinedByCode.set(code, date);
      }
    }
    memberJoinedByBoard.set(record.boardKey, joinedByCode);
    for (const [code, item] of memberBase) {
      const stockKey = `${record.boardKey}|${code}`;
      if (boardStocksSeen.has(stockKey)) continue;
      boardStocksSeen.add(stockKey);
      boardStocks.push({
        boardKey: record.boardKey,
        thscode: code,
        name: item.name,
        ticker: item.ticker || code.split(".")[0],
        joinedDate: joinedByCode.get(code) ?? record.startDate,
      });
    }

    const stats: BoardDailyStat[] = [];
    let prevCodes: Set<string> | null = null;
    for (const index of spanIndices) {
      const day = days[index];
      const activeMap = activeLimitUpByDay[index];
      const active: LimitUpPoolItem[] = [];
      for (const [code, joinedDate] of joinedByCode) {
        if (day.date < joinedDate) continue;
        const item = activeMap.get(code);
        if (item) active.push(item);
      }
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
      stats.push(stat);
      prevCodes = codes;
    }
    statsByBoard.set(record.boardKey, stats);
  }

  // 4 板块成员写入 limitUpByDay（成员已入池当日的有效涨停，不限涨停原因；同一只股票可归属多个板块）
  const limitUpByDay: Record<string, LimitUpPoolItem[]> = {};
  days.forEach((day, index) => {
    const items: LimitUpPoolItem[] = [];
    const activeMap = activeLimitUpByDay[index];
    for (const record of windowInstances) {
      if (!inSpan(record, day.date)) continue;
      const joinedByCode = memberJoinedByBoard.get(record.boardKey);
      if (!joinedByCode) continue;
      for (const [code, joinedDate] of joinedByCode) {
        if (day.date < joinedDate) continue;
        const item = activeMap.get(code);
        if (item) items.push({ ...item, limit_up_reason: record.boardKey });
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
    boardRegistry,
    boardStocks,
    ledgerByDay,
  };
}
