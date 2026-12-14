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
};

export type LimitDownPoolItem = {
  thscode: string;
  name: string;
  price_change_ratio_pct: number;
};

export type TradingDay = {
  date: string; // YYYY-MM-DD
  dateMs: number;
};

export type CellDisplay = {
  thscode: string;
  name: string;
  continueDayText: string;
  limitUpTime: string;
  changePct: number;
  isLimitUp: boolean;
  isLimitDown: boolean;
};

export type GridRow = {
  id: string;
  themeName: string;
  trackIndex: number;
  cells: Record<string, CellDisplay | null>;
};

export type EchelonGridData = {
  days: TradingDay[];
  rows: GridRow[];
};