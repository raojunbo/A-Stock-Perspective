import type { TradingDay } from "./types";

export type TimeRangePresetId =
  | "2w"
  | "1m"
  | "2m"
  | "3m"
  | "all";

export type TimeRangePreset = {
  id: TimeRangePresetId;
  label: string;
  /** 取最近 N 个交易日；all 表示不截断 */
  tradingDayCount: number | null;
};

export const TIME_RANGE_PRESETS: TimeRangePreset[] = [
  { id: "2w", label: "最近 2 周（约 10 个交易日）", tradingDayCount: 10 },
  { id: "1m", label: "最近 1 个月（约 22 个交易日）", tradingDayCount: 22 },
  { id: "2m", label: "最近 2 个月（约 44 个交易日）", tradingDayCount: 44 },
  { id: "3m", label: "最近 3 个月（约 66 个交易日）", tradingDayCount: 66 },
  { id: "all", label: "全部可用日期", tradingDayCount: null },
];

export const DEFAULT_TIME_RANGE_ID: TimeRangePresetId = "1m";

const STORAGE_KEY = "astp-time-range-preset";

export function loadTimeRangePreset(): TimeRangePresetId {
  if (typeof window === "undefined") return DEFAULT_TIME_RANGE_ID;
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw && TIME_RANGE_PRESETS.some((p) => p.id === raw)) {
    return raw as TimeRangePresetId;
  }
  return DEFAULT_TIME_RANGE_ID;
}

export function saveTimeRangePreset(id: TimeRangePresetId): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(STORAGE_KEY, id);
}

export function filterTradingDays(
  days: TradingDay[],
  presetId: TimeRangePresetId
): TradingDay[] {
  const preset = TIME_RANGE_PRESETS.find((p) => p.id === presetId);
  if (!preset?.tradingDayCount || days.length <= preset.tradingDayCount) {
    return days;
  }
  return days.slice(-preset.tradingDayCount);
}