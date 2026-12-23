import type { LimitUpBoardStyle, LimitUpPoolItem } from "./types";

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

export function isActiveLimitUpItem(item: LimitUpPoolItem): boolean {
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