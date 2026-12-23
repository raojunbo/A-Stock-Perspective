import type {
  LimitUpBoardStyle,
  LimitUpPoolItem,
  StockDailyPrice,
} from "./types";

export const LIMIT_UP_STYLE_LABELS: Record<LimitUpBoardStyle, string> = {
  one_word: "一字板",
  t_shape: "T字板",
  fast_seal: "秒板",
  natural: "实体换手板",
  broken_seal: "烂板",
  late_seal: "尾盘板",
  floor_to_ceiling: "地天板",
  reversal_wrap: "反包板",
};

export const LIMIT_UP_STYLE_DESCRIPTIONS: Record<LimitUpBoardStyle, string> = {
  one_word:
    "开盘直接涨停价，全天不开板；多为强利好、一致预期，连续一字后开板易大分歧。",
  t_shape: "涨停价开盘，盘中炸板后再回封；一字里面带分歧。",
  fast_seal: "高开后极短时间封板，分时笔直上去。",
  natural: "非一字，换手拉升后封板，最常见。",
  broken_seal: "多次触板反复打开，最后勉强封住；分歧大。",
  late_seal: "临近收盘才拉涨停；次日溢价往往不稳定。",
  floor_to_ceiling: "从跌停附近拉到涨停，极端分歧，风险极高。",
  reversal_wrap: "前一日断板/炸板收阴，当日再度涨停包住前阴。",
};

/** 数据库里存的是 text，读回时校验成合法形态（非法/空值返回 null） */
export function parseLimitUpBoardStyle(
  value: string | null | undefined
): LimitUpBoardStyle | null {
  return value && value in LIMIT_UP_STYLE_LABELS
    ? (value as LimitUpBoardStyle)
    : null;
}

function parseMinutes(t: string): number | null {
  if (t === "—" || !t) return null;
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export type LimitUpStyleContext = {
  /** 前一日炸板/断板收阴，当日又涨停 */
  brokeBoardYesterday?: boolean;
};

/** 涨跌停幅度：创业板/科创板 20%，北交所 30%，主板 ST 5%，其余 10% */
export function limitPctOf(thscode: string, isSt = false): number {
  if (thscode.startsWith("30") || thscode.startsWith("68")) return 20;
  if (/^(8|4|92)/.test(thscode)) return 30;
  return isSt ? 5 : 10;
}

export function isLimitUpPct(pct: number, thscode: string, isSt = false): boolean {
  return pct >= limitPctOf(thscode, isSt) - 0.15;
}

export function isLimitDownPct(pct: number, thscode: string, isSt = false): boolean {
  return pct <= -(limitPctOf(thscode, isSt) - 0.15);
}

export function isActiveLimitUpItem(item: LimitUpPoolItem): boolean {
  // 行情推导的涨停没有分时时间，按形态字段判定有效涨停
  if (item.price_derived) return true;
  return item.limit_up_time !== "—" && item.limit_up_time.length > 0;
}

/** 无显式字段时，用 open_times + 涨停时间 + 上下文近似归类 */
export function inferLimitUpBoardStyle(
  item: LimitUpPoolItem,
  ctx?: LimitUpStyleContext
): LimitUpBoardStyle {
  if (item.limit_up_board_style) return item.limit_up_board_style;
  if (item.intraday_limit_down) return "floor_to_ceiling";
  if (ctx?.brokeBoardYesterday) return "reversal_wrap";

  const mins = parseMinutes(item.limit_up_time);
  const opens = item.open_times ?? 0;

  if (opens === 0 && mins !== null && mins <= 9 * 60 + 26) return "one_word";
  if (opens === 1) return "t_shape";
  if (opens >= 3) return "broken_seal";
  if (mins !== null && mins >= 14 * 60 + 30) return "late_seal";
  if (opens === 0 && mins !== null && mins <= 9 * 60 + 38) return "fast_seal";
  return "natural";
}

export function formatLimitUpSubline(
  item: LimitUpPoolItem,
  style: LimitUpBoardStyle
): string {
  const board =
    item.continue_day_text?.trim() ||
    (item.continue_day_cnt > 0 ? `${item.continue_day_cnt}连板` : "首板");
  return `${board} · ${LIMIT_UP_STYLE_LABELS[style]}`;
}

export function formatNonLimitUpSubline(
  changePct: number,
  isLimitDown: boolean
): string {
  const pct =
    changePct >= 0
      ? `+${changePct.toFixed(2)}%`
      : `${changePct.toFixed(2)}%`;
  if (isLimitDown) return `跌停 · ${pct}`;
  return pct;
}

/** A 股两位小数报价，价差在 1 分钱内视为同价 */
const PRICE_EPS = 0.011;

export type DerivedLimitUpFields = {
  continueDayCnt: number;
  limitUpStyle: LimitUpBoardStyle;
  limitUpTime: string | null;
  openTimes: number | null;
  sealMoney: number | null;
  maxSealMoney: number | null;
};

/**
 * 涨停日派生字段（盘后作业写入 stock_daily_prices，页面直接读列，不再反推）：
 * - 连板数取涨停池口径（continue_day_cnt），比按行情回溯更准；
 * - 一字板 / T字板 / 地天板用当日 OHLC + 昨收客观判定，优先于分时口径；
 * - 秒板 / 尾盘板 / 烂板依赖涨停时间与开板次数，取涨停池字段。
 * 非涨停日不调用本函数，对应列留空。
 */
export function deriveDailyLimitUpFields(
  item: LimitUpPoolItem,
  quote: StockDailyPrice,
  name: string
): DerivedLimitUpFields {
  const isSt = /ST/i.test(name);
  const close = quote.closePrice;
  const prev = quote.prevPrice;
  const sameClose = (value: number) =>
    value > 0 && Math.abs(value - close) <= PRICE_EPS;

  const touchedLimitDown =
    prev > 0 &&
    quote.lowPrice > 0 &&
    ((quote.lowPrice - prev) / prev) * 100 <= -(limitPctOf(quote.thscode, isSt) - 0.15);

  const mins = parseMinutes(item.limit_up_time);
  const opens = item.open_times;
  const openCount = opens ?? 0;

  let style: LimitUpBoardStyle;
  if (touchedLimitDown) {
    style = "floor_to_ceiling";
  } else if (
    sameClose(quote.openPrice) &&
    sameClose(quote.highPrice) &&
    sameClose(quote.lowPrice)
  ) {
    style = "one_word";
  } else if (sameClose(quote.openPrice)) {
    style = "t_shape";
  } else if (openCount >= 3) {
    style = "broken_seal";
  } else if (mins !== null && mins >= 14 * 60 + 30) {
    style = "late_seal";
  } else if (openCount === 0 && mins !== null && mins <= 9 * 60 + 38) {
    style = "fast_seal";
  } else {
    style = "natural";
  }

  return {
    continueDayCnt: item.continue_day_cnt > 0 ? item.continue_day_cnt : 1,
    limitUpStyle: style,
    limitUpTime:
      item.limit_up_time && item.limit_up_time !== "—" ? item.limit_up_time : null,
    openTimes: opens,
    sealMoney: item.seal_money,
    maxSealMoney: item.max_seal_money,
  };
}