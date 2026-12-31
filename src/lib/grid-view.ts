import type { CellDisplay, TradingDay } from "./types";

/** 梯队网格视图模式：标准（逐日详版）/ 紧凑（逐日窄列）/ 全景（极窄逐日色块列） */
export type GridViewMode = "standard" | "compact" | "overview";

export type GridViewModeOption = {
  id: GridViewMode;
  label: string;
  title: string;
};

export const GRID_VIEW_MODE_OPTIONS: GridViewModeOption[] = [
  {
    id: "standard",
    label: "标准",
    title: "逐日展示完整单元格（股票名、连板/涨跌幅、封板细节）",
  },
  {
    id: "compact",
    label: "紧凑",
    title: "逐日展示但缩窄列宽、压缩行高，只保留股票简称与连板/涨跌幅",
  },
  {
    id: "overview",
    label: "全景",
    title: "一天一列极窄色块列，一屏看更多交易日，悬停查看完整明细",
  },
];

export const DEFAULT_GRID_VIEW_MODE: GridViewMode = "standard";

export function isGridViewMode(value: unknown): value is GridViewMode {
  return (
    value === "standard" || value === "compact" || value === "overview"
  );
}

export const GRID_VIEW_STORAGE_KEY = "astp-echelon-view-mode-v1";

export function loadGridViewMode(): GridViewMode {
  if (typeof window === "undefined") return DEFAULT_GRID_VIEW_MODE;
  try {
    const raw = window.localStorage.getItem(GRID_VIEW_STORAGE_KEY);
    // 兼容旧版按周聚合的全景模式标识
    if (raw === "weekly") return "overview";
    return isGridViewMode(raw) ? raw : DEFAULT_GRID_VIEW_MODE;
  } catch {
    return DEFAULT_GRID_VIEW_MODE;
  }
}

const CHANGE_EVENT = "astp-echelon-view-mode-change";

/** 保存并广播视图模式变化，供页面内多个网格同步 */
export function setGridViewMode(mode: GridViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GRID_VIEW_STORAGE_KEY, mode);
  } catch {
    // 隐私模式等无法写入时忽略
  }
  window.dispatchEvent(new CustomEvent<GridViewMode>(CHANGE_EVENT, { detail: mode }));
}

export function subscribeGridViewMode(
  listener: (mode: GridViewMode) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    listener((event as CustomEvent<GridViewMode>).detail);
  };
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function parseIsoDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
}

/** 网格的一列：所有模式均为一天一列，不合并交易日 */
export type DayColumn = {
  key: string;
  /** 该列包含的交易日（恒为单日） */
  dates: string[];
  dateLabel: string;
  subLabel: string;
};

export function buildDayColumns(
  days: TradingDay[],
  mode: GridViewMode
): DayColumn[] {
  return days.map((day) => {
    const dt = parseIsoDate(day.date);
    const weekdayChar = WEEKDAYS[dt.getUTCDay()];
    return {
      key: day.date,
      dates: [day.date],
      dateLabel: mode === "standard" ? day.date : day.date.slice(5),
      subLabel: mode === "overview" ? weekdayChar : `周${weekdayChar}`,
    };
  });
}

/** 紧凑模式股票简称：取名称前两个字，方便窄列里认出股票 */
export function compactStockName(name: string): string {
  return name.trim().slice(0, 2) || name;
}

/** 紧凑模式单元格短文案：连板数 / 涨跌幅 */
export function compactCellText(cell: CellDisplay): string {
  if (cell.isLimitUp) {
    const board = cell.subline.split(" · ")[0]?.trim();
    return board || "涨停";
  }
  if (cell.isLimitDown) return "跌停";
  const pct = `${Math.abs(cell.changePct).toFixed(1)}%`;
  return cell.changePct >= 0 ? `+${pct}` : `-${pct}`;
}

/** 全景（极窄色块列）单元格文案：只保留极短字样，如 3板 / 首 / +5 */
export function overviewCellText(cell: CellDisplay): string {
  if (cell.isLimitUp) {
    const board = cell.subline.split(" · ")[0]?.trim() ?? "";
    if (!board) return "停";
    if (board === "首板") return "首";
    const daysBoard = board.match(/^\d+天(\d+)板$/);
    if (daysBoard) return `${daysBoard[1]}板`;
    return board.replace("连板", "板");
  }
  if (cell.isLimitDown) return "跌";
  const rounded = Math.round(cell.changePct);
  if (rounded === 0) return "0";
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}
