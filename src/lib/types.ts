/** 涨停分时 / 封板形态（单元格第二行展示） */
export type LimitUpBoardStyle =
  | "one_word"
  | "t_shape"
  | "fast_seal"
  | "natural"
  | "broken_seal"
  | "late_seal"
  | "floor_to_ceiling"
  | "reversal_wrap";

/** 对齐扶摇 limit-up-pool item 字段 */
export type LimitUpPoolItem = {
  thscode: string;
  ticker: string;
  name: string;
  is_st: boolean;
  is_new: boolean;
  last_price: number;
  price_change_ratio_pct: number;
  limit_up_time: string;
  limit_up_reason: string | null;
  continue_day_text: string;
  continue_day_cnt: number;
  seal_money: number;
  max_seal_money: number;
  open_times: number | null;
  /** 显式形态（有则优先）；否则由 open_times、涨停时间等推断 */
  limit_up_board_style?: LimitUpBoardStyle;
  /** 当日曾触及跌停区后再封板 → 地天板 */
  intraday_limit_down?: boolean;
  /** 由每日行情（OHLC）推导的涨停，无分时数据（无涨停时间） */
  price_derived?: boolean;
};

export type LimitDownPoolItem = {
  thscode: string;
  name: string;
  price_change_ratio_pct: number;
};

/** 全市场每日情绪统计（market_daily_stats 一行） */
export type MarketDailyStat = {
  tradeDate: string;
  limitUpCount: number;
  limitDownCount: number;
  limitBreakCount: number;
  continuedCount: number;
};

export type TradingDay = {
  date: string; // YYYY-MM-DD
  dateMs: number;
};

export type CellDisplay = {
  thscode: string;
  name: string;
  /** 第二行：涨停为「连板 · 类型」，非涨停为涨跌幅等 */
  subline: string;
  changePct: number;
  isLimitUp: boolean;
  isLimitDown: boolean;
  /** 非涨停日收盘价（来自 stock_daily_prices） */
  closePrice?: number;
  limitUpBoardStyle?: LimitUpBoardStyle;
  /** 涨停日封板时间（HH:MM） */
  limitUpTime?: string;
  /** 涨停日当前封单额（元） */
  sealMoney?: number;
  /** 涨停日盘中最高封单额（元） */
  maxSealMoney?: number;
  /** 涨停日开板（炸板）次数，0 表示未炸 */
  openTimes?: number | null;
};

/** 个股辨识度（人工标记，后续由盘后作业自动生成） */
export const RECOGNITION_VALUES = [
  "总龙头",
  "板块龙",
  "卡位龙1",
  "卡位龙2",
  "卡位龙3",
] as const;

export type Recognition = (typeof RECOGNITION_VALUES)[number];

/** 旧版标记值兼容映射：历史数据折算到新类型（「其他」视为无标记） */
const LEGACY_RECOGNITION_MAP: Record<string, Recognition> = {
  龙头: "板块龙",
  卡位: "卡位龙1",
};

export function normalizeRecognition(value: unknown): Recognition | null {
  if (typeof value !== "string") return null;
  if ((RECOGNITION_VALUES as readonly string[]).includes(value)) {
    return value as Recognition;
  }
  return LEGACY_RECOGNITION_MAP[value] ?? null;
}

export type GridRow = {
  id: string;
  themeName: string;
  /** 题材内梯队序号（越小越靠上；首次出现时按当日连板/封单等确定） */
  trackIndex: number;
  thscode: string;
  displayName: string;
  cells: Record<string, CellDisplay | null>;
};

export type EchelonGridData = {
  days: TradingDay[];
  rows: GridRow[];
};

/** 板块情绪周期阶段（用户点击日期格手填，6 档） */
export const THEME_STAGES = [
  "启动",
  "发酵",
  "高潮",
  "分歧",
  "退潮",
  "冰点",
] as const;

export type ThemeStageLabel = (typeof THEME_STAGES)[number];

/** 板块实例（Supabase board_registry 一行）：同名分词在不同时间再次成组会生成新实例 */
export type BoardRecord = {
  boardKey: string;
  name: string;
  startDate: string;
  endDate: string | null;
  groupedDates: string[];
  createdAt: string;
  updatedAt: string;
};

/** boardKey -> 板块实例 */
export type BoardRegistry = Record<string, BoardRecord>;

/** 板块跟踪股票池（board_stocks 一行）：入池后永久保留，只增不删 */
export type BoardStockRecord = {
  boardKey: string;
  thscode: string;
  name: string;
  ticker: string;
  joinedDate: string;
  /** 成员行首次写入时间（用于判断板块最近新增成员） */
  createdAt?: string;
};

/** 跟踪股票每日行情（stock_daily_prices 一行，字段对齐同花顺行情接口） */
export type StockDailyPrice = {
  thscode: string;
  tradeDate: string;
  dateMs?: number;
  ticker: string;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  prevPrice: number;
  priceChange: number;
  priceChangeRatioPct: number;
  volume: number;
  turnover: number;
  adjust: "none" | "forward" | "backward";
  /** 涨停日派生字段（盘后作业写入；非涨停日为 null） */
  continueDayCnt?: number | null;
  limitUpStyle?: LimitUpBoardStyle | null;
  limitUpTime?: string | null;
  openTimes?: number | null;
  sealMoney?: number | null;
  maxSealMoney?: number | null;
};

/** 板块汇总信息，来自概念融合结果（板块 = 涨停原因分词实例） */
export type BoardMetaSummary = {
  boardKey: string;
  name: string;
  /** 启动日：板块内最先涨停的日期 */
  startDate: string;
  /** 成组日：首次达到成组阈值（进入视野）的日期 */
  groupedDate: string;
  endDate: string | null;
  rank: number;
  /** 最新交易日涨停家数 */
  latestCount: number;
  latestMaxBoard: number;
  latestAliveCount: number;
  latestSealRate: number;
  peakCount: number;
  /** 前一交易日涨停家数（环比用，无前一交易日时为 0） */
  prevCount?: number;
  /** 前一交易日最高板（环比用，无前一交易日时为 0） */
  prevMaxBoard?: number;
};

/** 分词台账条目：当日拆出的每个 token（含被过滤的），供分词优化回溯 */
export type NarrativeTokenStat = {
  name: string;
  count: number;
  /** grouped=成组进主表（≥4家且非噪声）| below=非噪声但未达阈值 | noise=被噪声/事件词表过滤 */
  status: "grouped" | "below" | "noise";
  stocks: { thscode: string; name: string }[];
};

export type DailyNarrativeLedger = {
  date: string;
  tokens: NarrativeTokenStat[];
};

/** 题材 -> 板块（多对多） */
export type ThemeBoardMap = Record<string, string[]>;

/** 工作台市场快照（同花顺真实数据 + 概念融合产物） */
export type MarketSnapshot = {
  days: TradingDay[];
  limitUpByDay: Record<string, LimitUpPoolItem[]>;
  limitDownByDay: Record<string, LimitDownPoolItem[]>;
  extraQuotesByDay: Record<
    string,
    { thscode: string; name: string; price_change_ratio_pct: number }[]
  >;
  themeBoards: ThemeBoardMap;
  /** 当日涨停原因聚类板块（≥4 家分词，一 token 一板块），按家数降序 */
  boardOrder?: string[];
  boardMeta?: Record<string, BoardMetaSummary>;
  /** 每日行情价格（用于生命周期回撤计算，不写入 fusion.json） */
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
};

/** 用户跟踪板块（user_tracked_boards 一行） */
export type TrackedBoardEndReason = "manual" | "inactive_10d";

export type TrackedBoard = {
  id: string;
  /** 直接等于 id（UUID），跟踪页内部统一作为 boardKey */
  boardKey: string;
  sourceBoardKey: string;
  sourceName: string;
  sourceStartDate: string;
  sourceGroupedDate: string;
  sourceEndDate: string | null;
  name: string;
  status: "active" | "ended";
  endedAt: string | null;
  endReason: TrackedBoardEndReason | null;
  pinnedAt: string | null;
  isMainline: boolean;
  createdAt: string;
  updatedAt: string;
};

/** 用户跟踪板块内的股票（user_tracked_board_stocks 一行） */
export type TrackedBoardStock = {
  trackedBoardId: string;
  thscode: string;
  name: string;
  ticker: string;
  joinedDate: string;
  source: "auto" | "manual";
  status: "active" | "removed";
  removedAt: string | null;
  historyStartDate: string | null;
  historyBackfilledAt: string | null;
};