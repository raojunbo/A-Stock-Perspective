import type { CellDisplay, ThemeStageLabel, TradingDay } from "./types";

/** 梯队网格视图模式：标准（逐日详版）/ 紧凑（逐日窄列）/ 全景（按周聚合） */
export type GridViewMode = "standard" | "compact" | "weekly";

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
    title: "逐日展示但缩窄列宽、压缩行高，只保留连板/涨跌幅等核心信息",
  },
  {
    id: "weekly",
    label: "全景",
    title: "按自然周聚合日期列，适合回看长周期板块的全貌",
  },
];

export const DEFAULT_GRID_VIEW_MODE: GridViewMode = "standard";

export function isGridViewMode(value: unknown): value is GridViewMode {
  return (
    value === "standard" || value === "compact" || value === "weekly"
  );
}

export const GRID_VIEW_STORAGE_KEY = "astp-echelon-view-mode-v1";

export function loadGridViewMode(): GridViewMode {
  if (typeof window === "undefined") return DEFAULT_GRID_VIEW_MODE;
  try {
    const raw = window.localStorage.getItem(GRID_VIEW_STORAGE_KEY);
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

/** 所在自然周的周一（UTC 日期计算，避免本地时区偏移） */
function weekKeyOf(date: string): string {
  const dt = parseIsoDate(date);
  const offset = (dt.getUTCDay() + 6) % 7;
  dt.setUTCDate(dt.getUTCDate() - offset);
  return dt.toISOString().slice(0, 10);
}

/** 网格的一列：逐日模式一列一天，全景模式一列一周 */
export type DayColumn = {
  key: string;
  /** 该列包含的交易日（按时间升序） */
  dates: string[];
  dateLabel: string;
  subLabel: string;
};

export function buildDayColumns(
  days: TradingDay[],
  mode: GridViewMode
): DayColumn[] {
  if (mode !== "weekly") {
    return days.map((day) => {
      const dt = parseIsoDate(day.date);
      const weekday = `周${WEEKDAYS[dt.getUTCDay()]}`;
      return {
        key: day.date,
        dates: [day.date],
        dateLabel:
          mode === "compact" ? day.date.slice(5) : day.date,
        subLabel: weekday,
      };
    });
  }
  const columns: DayColumn[] = [];
  let currentWeek = "";
  for (const day of days) {
    const week = weekKeyOf(day.date);
    const last = columns[columns.length - 1];
    if (last && week === currentWeek) {
      last.dates.push(day.date);
      continue;
    }
    currentWeek = week;
    columns.push({
      key: day.date,
      dates: [day.date],
      dateLabel: day.date.slice(5),
      subLabel: "",
    });
  }
  for (const column of columns) {
    const first = column.dates[0].slice(5);
    const last = column.dates[column.dates.length - 1].slice(5);
    column.dateLabel = first === last ? first : `${first}~${last}`;
    column.subLabel = `${column.dates.length}个交易日`;
  }
  return columns;
}

/** 全景模式下一周的单只股票聚合结果 */
export type WeekCellSummary = {
  /** 当周最强单元格：优先最后一个涨停日，否则涨跌幅最大日 */
  strongest: CellDisplay;
  /** 当周涨停天数 */
  limitUpCount: number;
  /** 当周全部有效单元格（按日期升序） */
  weekCells: { date: string; cell: CellDisplay }[];
};

export function summarizeWeekCells(
  dates: string[],
  cells: Record<string, CellDisplay | null>
): WeekCellSummary | null {
  const weekCells: { date: string; cell: CellDisplay }[] = [];
  for (const date of dates) {
    const cell = cells[date];
    if (cell) weekCells.push({ date, cell });
  }
  if (weekCells.length === 0) return null;
  let strongest: CellDisplay | null = null;
  let limitUpCount = 0;
  for (const { cell } of weekCells) {
    if (!cell.isLimitUp) continue;
    limitUpCount += 1;
    // 连板高度通常随日期递增，取当周最后一个涨停日
    strongest = cell;
  }
  if (!strongest) {
    for (const { cell } of weekCells) {
      if (!strongest || cell.changePct > strongest.changePct) strongest = cell;
    }
  }
  return { strongest: strongest!, limitUpCount, weekCells };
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

/** 全景模式单元格悬浮提示：逐日列出当周明细 */
export function weeklyCellTooltip(
  weekCells: { date: string; cell: CellDisplay }[]
): string {
  return weekCells
    .map(({ date, cell }) => {
      const detail = cell.subline || compactCellText(cell);
      return `${date.slice(5)} ${cell.name} ${detail}`;
    })
    .join("\n");
}

/** 全景模式阶段格：收集一周内已填阶段，按时间保序去重 */
export function collectWeekStages(
  dates: string[],
  getStage: (date: string) => ThemeStageLabel | undefined
): ThemeStageLabel[] {
  const list: ThemeStageLabel[] = [];
  for (const date of dates) {
    const stage = getStage(date);
    if (stage && list[list.length - 1] !== stage) list.push(stage);
  }
  return list;
}
