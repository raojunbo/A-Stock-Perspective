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

/** 时间范围预设里需要的最大交易日数（供拉取交易日窗口对齐） */
export function maxPresetTradingDayCount(): number {
  const counts = TIME_RANGE_PRESETS.map((p) => p.tradingDayCount).filter(
    (n): n is number => n != null
  );
  return counts.length > 0 ? Math.max(...counts) : 22;
}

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

const CHANGE_EVENT = "astp-time-range-change";

/** 保存并广播时间范围变化，供页面内多个组件同步 */
export function setTimeRangePreset(id: TimeRangePresetId): void {
  if (typeof window === "undefined") return;
  saveTimeRangePreset(id);
  window.dispatchEvent(new CustomEvent<TimeRangePresetId>(CHANGE_EVENT, { detail: id }));
}

export function subscribeTimeRangePreset(
  listener: (id: TimeRangePresetId) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    listener((event as CustomEvent<TimeRangePresetId>).detail);
  };
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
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