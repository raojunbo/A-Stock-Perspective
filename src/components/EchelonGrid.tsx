"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RECOGNITION_VALUES,
  THEME_STAGES,
  normalizeRecognition,
  type BoardMetaSummary,
  type EchelonGridData,
  type CellDisplay,
  type GridRow,
  type Recognition,
  type ThemeStageLabel,
} from "@/lib/types";
import { cellColorClass, type CellColorClass } from "@/lib/echelon";
import {
  customBoardKey,
  isCustomBoardKey,
  isMergeBoardKey,
  isVirtualBoardKey,
  mergeBoardKey,
  mergeGroupKeyOf,
  remapRecognition,
  type BoardMergeGroup,
} from "@/lib/board-merge";
import type { TrackedBoardRowInfo } from "@/lib/tracked-boards";
import { LIMIT_UP_STYLE_DESCRIPTIONS } from "@/lib/limit-up-style";
import { buildPowerChart } from "@/lib/power-chart";
import type { ThemeLifecycle } from "@/lib/theme-lifecycle";
import { PowerChart } from "@/components/PowerChart";
import { StockChart } from "@/components/StockChart";
import { buildStockChartBars, formatVolume } from "@/lib/stock-chart";
import { boardRowId, formatBoardLabel } from "@/lib/board-label";
import {
  GRID_VIEW_MODE_OPTIONS,
  buildDayColumns,
  compactCellText,
  compactStockName,
  overviewCellText,
  type GridViewMode,
} from "@/lib/grid-view";
import type { StockDailyPrice } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/** 各视图模式的列宽、行高与信息密度令牌（左右两栏必须共用，保证行高对齐） */
const GRID_DENSITY: Record<
  GridViewMode,
  {
    colWidth: number;
    /** 左侧板块头与右侧周期阶段格共用的高度类 */
    headHeightClass: string;
    /** 紧凑/全景模式下的股票行高度类 */
    stockRowClass: string;
    /** 是否展示板块名下方的来源/统计小字 */
    showBoardMeta: boolean;
  }
> = {
  standard: {
    colWidth: 126,
    headHeightClass: "h-14",
    stockRowClass: "min-h-[48px]",
    showBoardMeta: true,
  },
  compact: {
    colWidth: 68,
    headHeightClass: "h-12",
    // 左标签两行文字（leading-5 + leading-4 = 36px）+ 1px 底边线，右侧单元格按同高对齐
    stockRowClass: "min-h-[37px]",
    showBoardMeta: false,
  },
  overview: {
    colWidth: 28,
    headHeightClass: "h-12",
    stockRowClass: "min-h-[37px]",
    showBoardMeta: false,
  },
};
/** 左栏默认宽度；可拖动右边缘调整，范围见下 */
const LABEL_WIDTH_DEFAULT = 182;
const LABEL_WIDTH_MIN = 172;
const LABEL_WIDTH_MAX = 220;
const LABEL_WIDTH_STORAGE_KEY = "echelon-label-width-v1";

function clampLabelWidth(width: number): number {
  return Math.min(LABEL_WIDTH_MAX, Math.max(LABEL_WIDTH_MIN, Math.round(width)));
}
/** 分组数超过该阈值时默认全部折叠（真实数据板块较多） */
const DEFAULT_COLLAPSE_GROUP_THRESHOLD = 40;
/** 行数超过该阈值时默认全部折叠（TopN 官方成分多归属数据量大） */
const DEFAULT_COLLAPSE_ROW_THRESHOLD = 600;

/** 左侧板块内股票标签配色 */
const RECOGNITION_TAG_CLASS: Record<Recognition, string> = {
  总龙头: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  板块龙: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  卡位龙1: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  卡位龙2: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  卡位龙3: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

const RECOGNITION_STORAGE_KEY = "echelon-recognition-v1";
const FAVORITES_STORAGE_KEY = "echelon-board-favorites-v1";
const STOCK_ORDER_STORAGE_KEY = "echelon-stock-order-v1";
const BOARD_ORDER_STORAGE_KEY = "echelon-board-order-v1";
const STAGE_STORAGE_KEY = "echelon-board-stages-v1";
/** 远端周期阶段写入失败标记（表未建/网络异常时置位，下次加载用本地镜像兜底恢复） */
const STAGE_SYNC_FAILED_KEY = "echelon-board-stages-sync-failed-v1";

function markStageSyncFailed() {
  try {
    window.localStorage.setItem(STAGE_SYNC_FAILED_KEY, "1");
  } catch {
    // 隐私模式等无法写入时忽略
  }
}

function clearStageSyncFailed() {
  try {
    window.localStorage.removeItem(STAGE_SYNC_FAILED_KEY);
  } catch {
    // 隐私模式等无法写入时忽略
  }
}
/** 长按多久后股票行「浮动」，进入可拖动状态 */
const STOCK_LONG_PRESS_MS = 320;
/** 长按期间允许的手指/指针抖动幅度，超过则视为点击或滚动 */
const STOCK_PRESS_MOVE_TOLERANCE = 8;

/** 按用户自定义 thscode 顺序稳定排序；未记录的新股票保持原顺序排在后面 */
function orderRowsByUser(rows: GridRow[], order?: string[]): GridRow[] {
  if (!order || order.length === 0) return rows;
  const indexByCode = new Map<string, number>();
  order.forEach((thscode, index) => {
    if (!indexByCode.has(thscode)) indexByCode.set(thscode, index);
  });
  const last = Number.MAX_SAFE_INTEGER;
  return rows
    .map((row, index) => ({
      row,
      index,
      rank: indexByCode.get(row.thscode) ?? last,
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((item) => item.row);
}

/** 板块标题上的特别关注星标：未关注灰色描边，已关注黄色实心 */
function FollowStar({ followed }: { followed: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className="h-3.5 w-3.5 shrink-0"
      fill={followed ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden
    >
      <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L1.5 7.7l5.9-.8L10 1.5z" />
    </svg>
  );
}

function LabelResizeHandle({
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整板块列宽度"
      title="拖动调整宽度"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className="absolute right-0 top-0 z-20 h-full w-1.5 translate-x-1/2 cursor-col-resize touch-none hover:bg-amber-500/40 active:bg-amber-500/60"
    />
  );
}

/**
 * 阶段配色与行情涨跌停同源：涨停红基准 #A62424（深色主题 #9C0C0C）、跌停绿基准 #24A660（深色主题 #0C9C4E）
 * （见 src/lib/echelon.ts 的 UP_TIER_STYLES / DOWN_TIER_STYLES）
 * 浅色主题直接用实底，深色主题用基准色半透叠加
 */

/** 左侧现阶段徽标 / 通用淡底胶囊 */
const STAGE_BADGE_CLASS: Record<ThemeStageLabel, string> = {
  冰点: "bg-[#38BDF8]/15 text-[#0C4A6E] dark:text-sky-300",
  启动: "bg-[#A62424]/15 text-[#A62424] dark:text-red-300",
  发酵: "bg-[#A62424]/15 text-[#A62424] dark:text-red-300",
  高潮: "bg-[#A62424]/20 text-[#A62424] dark:text-red-300",
  分歧: "bg-[#EAB308]/15 text-[#7A5C00] dark:text-yellow-300",
  退潮: "bg-[#24A660]/20 text-[#1B7A47] dark:text-emerald-300",
};

/** 右侧日期区阶段格：整格背景 + 文字（启动/发酵/高潮=涨停红，分歧=黄（暂停缓和），退潮=跌停绿，冰点=冰蓝） */
const STAGE_CELL_CLASS: Record<ThemeStageLabel, string> = {
  冰点: "bg-[#D6EAF8] text-[#0C4A6E] dark:bg-[#38BDF8]/25 dark:text-sky-200",
  启动: "bg-[#A62424] text-white dark:bg-[#9C0C0C]/75 dark:text-white",
  发酵: "bg-[#A62424] text-white dark:bg-[#9C0C0C]/75 dark:text-white",
  高潮: "bg-[#A62424] text-white dark:bg-[#9C0C0C]/75 dark:text-white",
  分歧: "bg-[#F6E3A1] text-[#5F4A00] dark:bg-[#EAB308]/30 dark:text-yellow-100",
  退潮: "bg-[#24A660] text-zinc-900 dark:bg-[#0C9C4E]/75 dark:text-white",
};

/** 阶段菜单色点：实色圆点 */
const STAGE_DOT_CLASS: Record<ThemeStageLabel, string> = {
  冰点: "bg-[#38BDF8]",
  启动: "bg-[#A62424]",
  发酵: "bg-[#A62424]",
  高潮: "bg-[#A62424]",
  分歧: "bg-[#EAB308]",
  退潮: "bg-[#24A660]",
};

/** 现阶段徽标 tooltip：填写日期与生命周期结束信息 */
function stageTooltip(
  stage: ThemeStageLabel,
  date: string,
  lc: ThemeLifecycle | undefined
): string {
  const parts = [`现阶段：${stage}`, `${date} 填写`];
  if (lc?.leaderAtEnd) {
    parts.push(
      `已结束：高标 ${lc.leaderAtEnd.name} 峰值 ${lc.leaderAtEnd.peakPrice.toFixed(2)} → ${lc.leaderAtEnd.lastPrice.toFixed(2)}`
    );
  } else if (lc?.status === "ended") {
    parts.push("已结束");
  }
  return parts.join(" · ");
}

/** 校验手填阶段值（库/本地存储读回时过滤脏数据） */
function normalizeStage(value: unknown): ThemeStageLabel | undefined {
  return typeof value === "string" &&
    (THEME_STAGES as readonly string[]).includes(value)
    ? (value as ThemeStageLabel)
    : undefined;
}

/** 较前一交易日增减：带符号数字 */
function signedDelta(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

/** 最高板升降箭头：↑1 / ↓2 / = */
function maxBoardDeltaArrow(delta: number): string {
  if (delta > 0) return `↑${delta}`;
  if (delta < 0) return `↓${Math.abs(delta)}`;
  return "=";
}

/** 环比配色：增加红、减少绿、持平灰 */
function deltaColorClass(delta: number): string {
  if (delta > 0) return "text-red-600 dark:text-red-400";
  if (delta < 0) return "text-emerald-600 dark:text-emerald-400";
  return "text-inkDim";
}

/** 涨停单元格封板细节：短文案（单元格第三行）+ 完整文案（悬浮提示） */
function buildSealDetail(
  cell: CellDisplay
): { short: string; full: string } | null {
  if (!cell.isLimitUp) return null;
  const hasTime = Boolean(cell.limitUpTime);
  const hasSeal = typeof cell.sealMoney === "number" && cell.sealMoney > 0;
  const hasMaxSeal =
    typeof cell.maxSealMoney === "number" && cell.maxSealMoney > 0;
  const hasOpen = typeof cell.openTimes === "number";
  if (!hasTime && !hasSeal && !hasMaxSeal && !hasOpen) return null;

  const shortParts: string[] = [];
  const fullParts: string[] = [];
  if (hasTime) {
    shortParts.push(cell.limitUpTime!);
    fullParts.push(`封板 ${cell.limitUpTime}`);
  }
  if (hasSeal) {
    const text = formatVolume(cell.sealMoney);
    shortParts.push(text);
    fullParts.push(`封单 ${text}`);
  }
  if (hasSeal && hasMaxSeal) {
    const max = cell.maxSealMoney!;
    const seal = cell.sealMoney!;
    if (max > seal) {
      const pct = Math.round(((max - seal) / max) * 100);
      shortParts.push(`回落${pct}%`);
      fullParts.push(`较最高封单回落 ${pct}%`);
    } else {
      shortParts.push("未回落");
      fullParts.push("封单未回落");
    }
  }
  if (hasOpen) {
    const times = cell.openTimes!;
    if (times > 0) {
      shortParts.push(`炸${times}`);
      fullParts.push(`炸板 ${times} 次`);
    } else {
      shortParts.push("未炸");
      fullParts.push("未炸板");
    }
  }
  return { short: shortParts.join(" · "), full: fullParts.join(" · ") };
}

function CellContent({
  cell,
  colors,
  variant = "standard",
  rowHeightClass,
  showSealDetail = false,
}: {
  cell: CellDisplay;
  colors: CellColorClass | null;
  variant?: "standard" | "compact" | "overview";
  rowHeightClass: string;
  showSealDetail?: boolean;
}) {
  const styleTitle = cell.limitUpBoardStyle
    ? LIMIT_UP_STYLE_DESCRIPTIONS[cell.limitUpBoardStyle]
    : undefined;
  const sealDetail = showSealDetail ? buildSealDetail(cell) : null;
  if (variant === "overview") {
    const fullTitle = [cell.name, cell.subline, sealDetail?.full]
      .filter(Boolean)
      .join(" · ");
    return (
      <div
        title={fullTitle || undefined}
        className={`flex ${rowHeightClass} items-center justify-center border-b border-line/40`}
      >
        <span
          className={`max-w-full truncate text-[10px] font-semibold leading-none ${colors?.fg ?? "text-ink"}`}
        >
          {overviewCellText(cell)}
        </span>
      </div>
    );
  }
  if (variant === "compact") {
    const fullTitle = [cell.name, cell.subline, sealDetail?.full]
      .filter(Boolean)
      .join(" · ");
    return (
      <div
        title={fullTitle || undefined}
        className={`flex ${rowHeightClass} flex-col items-center justify-center gap-0.5 border-b border-line/40 px-1`}
      >
        <span
          className={`max-w-full truncate text-[11px] leading-4 ${
            colors?.subFg ?? "text-inkMuted"
          }`}
        >
          {compactStockName(cell.name)}
        </span>
        <span
          className={`max-w-full truncate text-[13px] font-semibold leading-tight ${colors?.fg ?? "text-ink"}`}
        >
          {compactCellText(cell)}
        </span>
      </div>
    );
  }
  return (
    <div
      className={`flex ${rowHeightClass} flex-col justify-center gap-0 border-b border-line/40 px-2 py-0.5`}
    >
      <div
        className={`flex min-w-0 items-center gap-1 text-[15px] font-semibold leading-4 ${colors?.fg ?? "text-ink"}`}
      >
        <span className="truncate">{cell.name}</span>
      </div>
      {cell.subline ? (
        <div
          className={`truncate text-xs leading-tight ${
            colors?.subFg ??
            (cell.isLimitUp ? "text-amber-800 dark:text-amber-200" : "text-inkMuted")
          }`}
          title={styleTitle}
        >
          {cell.subline}
        </div>
      ) : null}
      {sealDetail ? (
        <div
          className={`truncate text-[10px] leading-3 opacity-80 ${
            colors?.subFg ?? "text-amber-800 dark:text-amber-200"
          }`}
          title={sealDetail.full}
        >
          {sealDetail.short}
        </div>
      ) : null}
    </div>
  );
}

function DataRow({
  row,
  columns,
  colWidth,
  viewMode,
  rowHeightClass,
  selected,
  flashColumn,
  showSealDetail = false,
  onSelect,
  onContextMenu,
}: {
  row: GridRow;
  columns: ReturnType<typeof buildDayColumns>;
  colWidth: number;
  viewMode: GridViewMode;
  rowHeightClass: string;
  selected?: boolean;
  /** 被点击表头选中的日期列（触发整列闪光） */
  flashColumn?: { date: string; seq: number } | null;
  showSealDetail?: boolean;
  onSelect?: (row: GridRow) => void;
  onContextMenu?: (
    row: GridRow,
    el: HTMLElement,
    point?: { x: number; y: number }
  ) => void;
}) {
  return (
    <div
      className={`flex cursor-pointer ${
        selected ? "outline outline-1 -outline-offset-1 outline-accent/60" : ""
      }`}
      onClick={() => onSelect?.(row)}
      onContextMenu={(event) => {
        if (!onContextMenu) return;
        event.preventDefault();
        onContextMenu(row, event.currentTarget, {
          x: event.clientX,
          y: event.clientY,
        });
      }}
    >
      {columns.map((column) => {
        const date = column.dates[0];
        const cell = row.cells[date];
        const colors = cell ? cellColorClass(cell) : null;
        const flash = flashColumn?.date === date;
        return (
          <div
            key={flash ? `${column.key}-flash-${flashColumn.seq}` : column.key}
            className={`relative shrink-0 border-r border-line/40 ${
              colors ? colors.bg : ""
            } ${colors?.ring ?? ""} ${flash ? "col-flash" : ""}`}
            style={{ width: colWidth, flex: "0 0 auto" }}
          >
            {cell ? (
              <CellContent
                cell={cell}
                colors={colors}
                variant={viewMode}
                rowHeightClass={rowHeightClass}
                showSealDetail={showSealDetail}
              />
            ) : (
              <div className={`${rowHeightClass} border-b border-line/40`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

type Props = {
  data: EchelonGridData;
  themeLifecycles?: ThemeLifecycle[];
  /** 页面模式：板块发现（只读）| 我的跟踪（个人工作台） */
  mode?: "discover" | "tracked";
  /** 是否启用个人能力（标记/阶段/排序/置顶）；板块发现页传 false */
  personalEnabled?: boolean;
  /** 过滤维度：全部 / 有辨识度标记 */
  filter?: "all" | "recognition";
  /** 融合产物：板块汇总（今日涨停家数 / 指标 tooltip） */
  boardMeta?: Record<string, BoardMetaSummary>;
  /** 板块发现：连续 10 个交易日无新增成员的系统板块 key（展示「冷却」） */
  systemCoolingBoardKeys?: string[];
  /** 是否在表格上方展示周期演变图 */
  showPower?: boolean;
  /** 个人手动辨识度标记，key = `${boardKey}|${thscode}` */
  initialMarks?: Record<string, Recognition>;
  /** 当前登录用户 id；无用户时降级为本地 localStorage */
  marksUserId?: string | null;
  /** 合并板块展示组：临时合并组（merge:）+ 自定义板块（custom:） */
  merges?: BoardMergeGroup[];
  /** 合并板块的行 id（`${boardKey}|${thscode}`）-> 包含该股票的成员跟踪板块 id；右键标记写回成员板块 */
  markTargetsByRow?: Record<string, string[]>;
  /** 当前用户置顶的跟踪板块 key；无用户时降级为本地 localStorage */
  initialFavorites?: string[];
  /** 当前用户板块内股票自定义顺序（boardKey -> thscode 数组）；无用户时降级为本地 localStorage */
  initialStockOrder?: Record<string, string[]>;
  /** 当前用户左侧板块自定义顺序（板块/分组 key 数组）；无用户时降级为本地 localStorage */
  initialBoardOrder?: string[];
  /** 当前用户手填的板块周期阶段（boardKey -> 交易日 -> 阶段）；无用户时降级为本地 localStorage */
  initialStages?: Record<string, Record<string, ThemeStageLabel>>;
  /** 每日行情（stock_daily_prices）：个股日 K 图表数据源 */
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
  /** 键盘 ↑↓ 切换股票是否可用（弹窗打开等场景禁用） */
  keyboardEnabled?: boolean;
  /** 已加入过跟踪的 source_board_key（板块发现页用） */
  trackedSourceBoardKeys?: string[];
  /** 板块发现：点击「去跟踪」 */
  onTrackBoard?: (sourceBoardKey: string) => void;
  /** 板块发现：点击「已跟踪」跳转到对应跟踪板块 */
  onOpenTrackedBoard?: (sourceBoardKey: string) => void;
  /** 我的跟踪：打开「调整股票」 */
  onManageStocks?: (boardKey: string) => void;
  /** 我的跟踪：结束跟踪 */
  onEndBoard?: (boardKey: string) => void;
  /** 我的跟踪：恢复跟踪 */
  onRestoreBoard?: (boardKey: string) => void;
  /** 我的跟踪：置顶 / 取消置顶 */
  onTogglePinBoard?: (boardKey: string, pinned: boolean) => void;
  /** 我的跟踪：没有生效股票的板块（渲染板块头 + 空占位） */
  emptyBoardKeys?: string[];
  /** 我的跟踪：左侧板块行展示信息 */
  trackedBoardInfo?: Record<string, TrackedBoardRowInfo>;
  /** 我的跟踪：手动股票行 key（`${boardKey}|${thscode}`），用于显示轻量「手动」标签 */
  manualStockKeys?: string[];
  /** 进入页面时聚焦的板块 key（从板块发现跳转） */
  focusBoardKey?: string;
  /** 网格视图模式：标准 / 紧凑 / 全景（按周聚合） */
  viewMode: GridViewMode;
  /** 切换网格视图模式 */
  onViewModeChange: (mode: GridViewMode) => void;
};

export function EchelonGrid({
  data,
  themeLifecycles = [],
  mode = "tracked",
  personalEnabled = true,
  filter = "all",
  boardMeta,
  systemCoolingBoardKeys,
  showPower = false,
  initialMarks,
  marksUserId,
  merges,
  markTargetsByRow,
  initialFavorites,
  initialStockOrder,
  initialBoardOrder,
  initialStages,
  stockPricesByDay,
  keyboardEnabled = true,
  trackedSourceBoardKeys,
  onTrackBoard,
  onOpenTrackedBoard,
  onManageStocks,
  onEndBoard,
  onRestoreBoard,
  onTogglePinBoard,
  emptyBoardKeys,
  trackedBoardInfo,
  manualStockKeys,
  focusBoardKey,
  viewMode,
  onViewModeChange,
}: Props) {
  const { days, rows } = data;
  const isDiscover = mode === "discover";
  const personalOn = personalEnabled && !isDiscover;
  const density = GRID_DENSITY[viewMode];
  const colWidth = density.colWidth;
  const stockRowHeightClass = density.stockRowClass;
  const columns = useMemo(
    () => buildDayColumns(days, viewMode),
    [days, viewMode]
  );
  const trackedSourceSet = useMemo(
    () => new Set(trackedSourceBoardKeys ?? []),
    [trackedSourceBoardKeys]
  );
  const manualSet = useMemo(() => new Set(manualStockKeys ?? []), [manualStockKeys]);
  const systemCoolingSet = useMemo(
    () => new Set(systemCoolingBoardKeys ?? []),
    [systemCoolingBoardKeys]
  );
  const newGroupedDates = useMemo(
    () => new Set(days.slice(-2).map((day) => day.date)),
    [days]
  );
  const [stockOrder, setStockOrder] = useState<Record<string, string[]>>(() => ({
    ...(initialStockOrder ?? {}),
  }));
  const stockOrderRef = useRef(stockOrder);
  const mergeByGroupKey = useMemo(() => {
    const map = new Map<string, BoardMergeGroup>();
    for (const group of merges ?? []) map.set(group.groupKey, group);
    return map;
  }, [merges]);
  const isVirtualGroup = useCallback(
    (groupKey: string) => {
      if (!isMergeBoardKey(groupKey) && !isCustomBoardKey(groupKey)) return false;
      return mergeByGroupKey.has(mergeGroupKeyOf(groupKey));
    },
    [mergeByGroupKey]
  );
  /** 成员板块 -> 合并后行所在的板块 key（临时合并 merge: / 自定义板块 custom:），用于映射辨识度标记 */
  const markAliasByBoardKey = useMemo(() => {
    const alias: Record<string, string> = {};
    for (const group of merges ?? []) {
      const target = group.permanent
        ? customBoardKey(group.groupKey)
        : mergeBoardKey(group.groupKey);
      for (const key of group.boardKeys) {
        if (!(key in alias)) alias[key] = target;
      }
    }
    return alias;
  }, [merges]);
  const lifecycleMap = useMemo(() => {
    const map = new Map<string, ThemeLifecycle>();
    for (const lc of themeLifecycles) {
      const prev = map.get(lc.reason);
      if (!prev || lc.startDate > prev.startDate) map.set(lc.reason, lc);
    }
    return map;
  }, [themeLifecycles]);

  const themeGroups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, GridRow[]>();
    for (const row of rows) {
      if (!map.has(row.themeName)) {
        order.push(row.themeName);
        map.set(row.themeName, []);
      }
      map.get(row.themeName)!.push(row);
    }
    for (const key of emptyBoardKeys ?? []) {
      if (!map.has(key)) {
        order.push(key);
        map.set(key, []);
      }
    }
    return order.map((themeName) => ({
      key: themeName,
      rows: orderRowsByUser(map.get(themeName)!, stockOrder[themeName]),
    }));
  }, [rows, stockOrder, emptyBoardKeys]);

  const allThemeNames = useMemo(() => {
    const names = new Set(rows.map((row) => row.themeName));
    for (const key of emptyBoardKeys ?? []) names.add(key);
    return names;
  }, [rows, emptyBoardKeys]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    // 真实数据板块多或行数大时默认折叠，先看板块全景，点击逐个展开
    const themeNames = new Set(rows.map((row) => row.themeName));
    for (const key of emptyBoardKeys ?? []) themeNames.add(key);
    const shouldCollapse =
      themeNames.size > DEFAULT_COLLAPSE_GROUP_THRESHOLD ||
      rows.length > DEFAULT_COLLAPSE_ROW_THRESHOLD;
    if (!shouldCollapse) return new Set<string>();
    if (focusBoardKey) themeNames.delete(focusBoardKey);
    return themeNames;
  });

  const seenThemes = useRef<Set<string>>(new Set());
  useEffect(() => {
    // 切换时间范围后新出现的板块也默认折叠，避免大范围视图重新展开
    const themeNames = allThemeNames;
    if (
      themeNames.size <= DEFAULT_COLLAPSE_GROUP_THRESHOLD &&
      rows.length <= DEFAULT_COLLAPSE_ROW_THRESHOLD
    ) {
      seenThemes.current = themeNames;
      return;
    }
    const unseen = [...themeNames].filter((name) => !seenThemes.current.has(name));
    seenThemes.current = themeNames;
    if (unseen.length > 0) {
      setCollapsed((prev) => new Set([...prev, ...unseen]));
    }
  }, [allThemeNames, rows.length]);

  useEffect(() => {
    if (!focusBoardKey) return;
    setCollapsed((prev) => {
      if (!prev.has(focusBoardKey)) return prev;
      const next = new Set(prev);
      next.delete(focusBoardKey);
      return next;
    });
    const timer = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-board-key="${CSS.escape(focusBoardKey)}"]`
      );
      el?.scrollIntoView({ block: "nearest" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [focusBoardKey]);

  const toggleTheme = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const [recognition, setRecognition] = useState<Record<string, Recognition>>(
    () => ({ ...(initialMarks ?? {}) })
  );
  const [recognitionReady, setRecognitionReady] = useState(false);
  const canPersistRemote = Boolean(
    personalOn && marksUserId && isSupabaseConfigured()
  );

  // 板块周期阶段（用户点击日期格手填）：登录写库，未登录降级 localStorage；
  // 所有用户都写本地镜像，登录用户远端写入失败过（表未建/断网）时刷新后用镜像兜底恢复
  const [stages, setStages] = useState<
    Record<string, Record<string, ThemeStageLabel>>
  >(() => {
    const init: Record<string, Record<string, ThemeStageLabel>> = {};
    for (const [boardKey, byDate] of Object.entries(initialStages ?? {})) {
      init[boardKey] = { ...byDate };
    }
    return init;
  });
  const [stagesReady, setStagesReady] = useState(false);

  useEffect(() => {
    if (!personalOn) {
      setStagesReady(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(STAGE_STORAGE_KEY);
      const syncFailed =
        window.localStorage.getItem(STAGE_SYNC_FAILED_KEY) === "1";
      if (raw && (!canPersistRemote || syncFailed)) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const restored: Record<string, Record<string, ThemeStageLabel>> = {};
          for (const [boardKey, value] of Object.entries(
            parsed as Record<string, unknown>
          )) {
            if (!value || typeof value !== "object") continue;
            const byDate: Record<string, ThemeStageLabel> = {};
            for (const [date, stage] of Object.entries(
              value as Record<string, unknown>
            )) {
              const valid = normalizeStage(stage);
              if (valid) byDate[date] = valid;
            }
            if (Object.keys(byDate).length > 0) restored[boardKey] = byDate;
          }
          // 库内数据优先，镜像只补库里没有的板块
          setStages((prev) => ({ ...restored, ...prev }));
        }
      }
    } catch {
      // 本地阶段记录损坏时忽略
    }
    setStagesReady(true);
  }, [canPersistRemote, personalOn]);

  useEffect(() => {
    if (!personalOn || !stagesReady) return;
    try {
      window.localStorage.setItem(STAGE_STORAGE_KEY, JSON.stringify(stages));
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [stages, stagesReady, personalOn]);

  useEffect(() => {
    if (!personalOn) {
      setRecognitionReady(true);
      return;
    }
    if (canPersistRemote) {
      setRecognitionReady(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(RECOGNITION_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const restored: Record<string, Recognition> = {};
          for (const [rowId, value] of Object.entries(
            parsed as Record<string, unknown>
          )) {
            const mark = normalizeRecognition(value);
            if (mark) restored[rowId] = mark;
          }
          // 本地镜像只存成员板块的标记：按当前合并配置映射到合并板块的行
          setRecognition((prev) => ({
            ...(remapRecognition(restored, markAliasByBoardKey) ?? {}),
            ...prev,
          }));
        }
      }
    } catch {
      // 本地标记损坏时忽略
    }
    setRecognitionReady(true);
  }, [canPersistRemote, personalOn, markAliasByBoardKey]);

  useEffect(() => {
    if (!personalOn || !recognitionReady || canPersistRemote) return;
    // 合并板块行上的标记由成员标记映射得到，不写入镜像，避免解除合并后残留
    const persisted: Record<string, Recognition> = {};
    for (const [rowId, mark] of Object.entries(recognition)) {
      const separator = rowId.lastIndexOf("|");
      const boardKey = separator >= 0 ? rowId.slice(0, separator) : rowId;
      if (isVirtualBoardKey(boardKey)) continue;
      persisted[rowId] = mark;
    }
    try {
      window.localStorage.setItem(
        RECOGNITION_STORAGE_KEY,
        JSON.stringify(persisted)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [recognition, recognitionReady, canPersistRemote, personalOn]);

  // 特别关注：有行 / 有记录即已关注，只用于列表置顶
  const [favorites, setFavorites] = useState<string[]>(() => initialFavorites ?? []);
  const [favoritesReady, setFavoritesReady] = useState(false);

  useEffect(() => {
    if (!personalOn) {
      setFavoritesReady(true);
      return;
    }
    if (canPersistRemote) {
      setFavoritesReady(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const restored = parsed.filter(
            (key): key is string => typeof key === "string" && key !== ""
          );
          // 初始置顶（服务端/本地跟踪板块）优先，本地镜像只补充
          setFavorites((prev) => [...new Set([...prev, ...restored])]);
        }
      }
    } catch {
      // 本地关注记录损坏时忽略
    }
    setFavoritesReady(true);
  }, [canPersistRemote, personalOn]);

  useEffect(() => {
    if (!personalOn || !favoritesReady || canPersistRemote) return;
    try {
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [favorites, favoritesReady, canPersistRemote, personalOn]);

  const followedSet = useMemo(() => new Set(favorites), [favorites]);

  const [stockOrderReady, setStockOrderReady] = useState(false);
  useEffect(() => {
    if (!personalOn) {
      setStockOrderReady(true);
      return;
    }
    if (canPersistRemote) {
      setStockOrderReady(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(STOCK_ORDER_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const restored: Record<string, string[]> = {};
          for (const [boardKey, value] of Object.entries(
            parsed as Record<string, unknown>
          )) {
            if (Array.isArray(value)) {
              restored[boardKey] = value.filter(
                (code): code is string => typeof code === "string" && code !== ""
              );
            }
          }
          setStockOrder((prev) => ({ ...restored, ...prev }));
        }
      }
    } catch {
      // 本地排序记录损坏时忽略
    }
    setStockOrderReady(true);
  }, [canPersistRemote, personalOn]);

  useEffect(() => {
    stockOrderRef.current = stockOrder;
    if (!personalOn || !stockOrderReady || canPersistRemote) return;
    try {
      window.localStorage.setItem(
        STOCK_ORDER_STORAGE_KEY,
        JSON.stringify(stockOrder)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [stockOrder, stockOrderReady, canPersistRemote, personalOn]);

  const [boardOrder, setBoardOrder] = useState<string[]>(() => [
    ...new Set(
      (initialBoardOrder ?? []).filter(
        (key): key is string => typeof key === "string" && key !== ""
      )
    ),
  ]);
  const boardOrderRef = useRef(boardOrder);

  useEffect(() => {
    boardOrderRef.current = boardOrder;
  }, [boardOrder]);

  const [boardOrderReady, setBoardOrderReady] = useState(false);
  useEffect(() => {
    if (!personalOn) {
      setBoardOrderReady(true);
      return;
    }
    try {
      const raw = window.localStorage.getItem(BOARD_ORDER_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const restored = parsed.filter(
            (key): key is string => typeof key === "string" && key !== ""
          );
          // 服务端初始排序优先；服务端为空（如表未建）时用本地镜像兜底恢复
          setBoardOrder((prev) => (prev.length > 0 ? prev : restored));
        }
      }
    } catch {
      // 本地板块排序记录损坏时忽略
    }
    setBoardOrderReady(true);
  }, [personalOn]);

  useEffect(() => {
    if (!personalOn || !boardOrderReady) return;
    try {
      window.localStorage.setItem(
        BOARD_ORDER_STORAGE_KEY,
        JSON.stringify(boardOrder)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [boardOrder, boardOrderReady, personalOn]);

  const isBoardEnded = useCallback(
    (groupKey: string) => trackedBoardInfo?.[groupKey]?.status === "ended",
    [trackedBoardInfo]
  );
  /** 板块周期实际写入的跟踪板块 id：合并板块写回全部成员（虚拟 key 无法入库/本地镜像） */
  const stageTargetKeys = useCallback(
    (groupKey: string) => {
      if (!isVirtualGroup(groupKey)) return [groupKey];
      return mergeByGroupKey.get(mergeGroupKeyOf(groupKey))?.boardKeys ?? [];
    },
    [isVirtualGroup, mergeByGroupKey]
  );
  const canEditBoard = useCallback(
    (groupKey: string) => personalOn && !isBoardEnded(groupKey),
    [personalOn, isBoardEnded]
  );

  /** 右键标记写回的板块：普通板块即自身；合并板块的虚拟 key 无法入库，写回包含该股票的成员板块 */
  const markTargetBoardIds = useCallback(
    (row: GridRow): string[] =>
      isVirtualGroup(row.themeName)
        ? markTargetsByRow?.[row.id] ?? []
        : [row.themeName],
    [isVirtualGroup, markTargetsByRow]
  );
  const canMarkRow = useCallback(
    (row: GridRow) =>
      personalOn &&
      !isBoardEnded(row.themeName) &&
      markTargetBoardIds(row).length > 0,
    [personalOn, isBoardEnded, markTargetBoardIds]
  );

  /**
   * 板块发现：固定按成组日倒序（最新在上），同成组日按名称；
   * 我的跟踪：优先按用户自定义板块顺序；未排序的新板块按未结束在上、已结束在下，
   * 组内置顶优先，再按创建/结束时间倒序，追加在末尾。
   */
  const allSortedGroups = useMemo(() => {
    const startOf = (key: string) => {
      const meta = boardMeta?.[key];
      return (
        meta?.groupedDate ??
        meta?.startDate ??
        trackedBoardInfo?.[key]?.sourceGroupedDate ??
        trackedBoardInfo?.[key]?.sourceStartDate ??
        lifecycleMap.get(key)?.startDate ??
        ""
      );
    };
    const nameOf = (key: string) =>
      boardMeta?.[key]?.name ??
      trackedBoardInfo?.[key]?.sourceName ??
      key;
    const sorted = [...themeGroups].sort((a, b) => {
      if (isDiscover) {
        const rankA = boardMeta?.[a.key]?.rank;
        const rankB = boardMeta?.[b.key]?.rank;
        if (rankA !== undefined && rankB !== undefined && rankA !== rankB) {
          return rankA - rankB;
        }
        const groupedA = startOf(a.key);
        const groupedB = startOf(b.key);
        if (groupedA !== groupedB) return groupedB.localeCompare(groupedA);
        return nameOf(a.key).localeCompare(nameOf(b.key), "zh-Hans-CN");
      }
      const infoA = trackedBoardInfo?.[a.key];
      const infoB = trackedBoardInfo?.[b.key];
      const endedDiff =
        Number(infoA?.status === "ended") - Number(infoB?.status === "ended");
      if (endedDiff !== 0) return endedDiff;
      const pinnedA = followedSet.has(a.key) || Boolean(infoA?.pinnedAt);
      const pinnedB = followedSet.has(b.key) || Boolean(infoB?.pinnedAt);
      const pinnedDiff = Number(pinnedB) - Number(pinnedA);
      if (pinnedDiff !== 0) return pinnedDiff;
      const timeA =
        infoA?.status === "ended"
          ? infoA.endedAt ?? infoA.createdAt
          : infoA?.createdAt ?? startOf(a.key);
      const timeB =
        infoB?.status === "ended"
          ? infoB.endedAt ?? infoB.createdAt
          : infoB?.createdAt ?? startOf(b.key);
      if (timeA !== timeB) return timeB.localeCompare(timeA);
      return nameOf(a.key).localeCompare(nameOf(b.key), "zh-Hans-CN");
    });
    if (isDiscover || boardOrder.length === 0) return sorted;
    const rank = new Map<string, number>();
    boardOrder.forEach((key, index) => {
      if (!rank.has(key)) rank.set(key, index);
    });
    const last = Number.MAX_SAFE_INTEGER;
    return sorted
      .map((group, index) => ({
        group,
        index,
        rank: rank.get(group.key) ?? last,
      }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((item) => item.group);
  }, [
    themeGroups,
    isDiscover,
    followedSet,
    boardMeta,
    trackedBoardInfo,
    lifecycleMap,
    boardOrder,
  ]);

  const sortedGroups = useMemo(() => {
    if (filter === "all") return allSortedGroups;
    const keep = (row: GridRow) => Boolean(recognition[row.id]);
    return allSortedGroups
      .map((group) => ({
        key: group.key,
        rows: group.rows.filter(keep),
      }))
      .filter((group) => group.rows.length > 0);
  }, [allSortedGroups, filter, recognition]);

  const allSortedKeys = useMemo(
    () => allSortedGroups.map((group) => group.key),
    [allSortedGroups]
  );
  const allSortedKeysRef = useRef<string[]>(allSortedKeys);
  useEffect(() => {
    allSortedKeysRef.current = allSortedKeys;
  }, [allSortedKeys]);

  /** 当前选中的股票（按板块 + 代码定位，同一只股票可属于多个板块） */
  const [selected, setSelected] = useState<{
    boardKey: string;
    thscode: string;
  } | null>(null);

  /** 点击表头后整列闪光提示：闪光结束后自动清除，不保留选中态 */
  const [flashColumn, setFlashColumn] = useState<{
    date: string;
    seq: number;
  } | null>(null);
  const flashSeqRef = useRef(0);
  const flashColumnOf = useCallback((date: string) => {
    flashSeqRef.current += 1;
    setFlashColumn({ date, seq: flashSeqRef.current });
  }, []);

  useEffect(() => {
    if (!flashColumn) return;
    const timer = window.setTimeout(() => setFlashColumn(null), 950);
    return () => window.clearTimeout(timer);
  }, [flashColumn]);

  /** 键盘导航清单：按左栏当前可见且已展开的股票行顺序展开（含筛选 / 置顶 / 自定义排序） */
  const navItems = useMemo(() => {
    const items: { boardKey: string; row: GridRow }[] = [];
    for (const group of sortedGroups) {
      if (collapsed.has(group.key)) continue;
      for (const row of group.rows) {
        items.push({ boardKey: group.key, row });
      }
    }
    return items;
  }, [sortedGroups, collapsed]);

  const selectedItem = useMemo(() => {
    if (!selected) return null;
    return (
      navItems.find(
        (item) =>
          item.boardKey === selected.boardKey &&
          item.row.thscode === selected.thscode
      ) ?? null
    );
  }, [selected, navItems]);

  const selectedIndex = selectedItem ? navItems.indexOf(selectedItem) : -1;

  const selectedBars = useMemo(() => {
    if (!selected || !selectedItem) return [];
    return buildStockChartBars(
      selected.thscode,
      selectedItem.row.displayName,
      stockPricesByDay ?? {}
    );
  }, [selected, selectedItem, stockPricesByDay]);

  const closeSelected = useCallback(() => setSelected(null), []);

  /** 分组在某日期的用户手填周期阶段（合并板块取成员中首个已填写的阶段） */
  const stageForGroup = (groupKey: string, date: string) => {
    for (const key of stageTargetKeys(groupKey)) {
      const stage = stages[key]?.[date];
      if (stage) return stage;
    }
    return undefined;
  };

  /** 分组现阶段：取已填写日期中最新交易日的阶段 */
  const latestStageForGroup = (
    groupKey: string
  ): { stage: ThemeStageLabel; date: string } | undefined => {
    const byDate: Record<string, ThemeStageLabel> = {};
    for (const key of stageTargetKeys(groupKey)) {
      for (const [date, stage] of Object.entries(stages[key] ?? {})) {
        if (!(date in byDate)) byDate[date] = stage;
      }
    }
    const dates = Object.keys(byDate);
    if (dates.length === 0) return undefined;
    const date = dates.sort((a, b) => b.localeCompare(a))[0];
    return { stage: byDate[date], date };
  };

  /** 板块日期展示：与最新交易日同年时省略年份（完整日期放 tooltip） */
  const latestYear = (days[days.length - 1]?.date ?? "").slice(0, 4);
  const shortDate = (value: string | undefined) =>
    value ? (value.slice(0, 4) === latestYear ? value.slice(5) : value) : "";

  /** 分组对应的板块汇总 */
  const metaForGroup = (groupKey: string): BoardMetaSummary | undefined =>
    boardMeta?.[groupKey];

  const powerData = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const group of sortedGroups) {
      const meta = boardMeta?.[group.key];
      labels[group.key] = meta
        ? formatBoardLabel(meta)
        : trackedBoardInfo?.[group.key]?.sourceName ?? group.key;
    }
    return buildPowerChart({ groups: sortedGroups, days, recognition, labels });
  }, [sortedGroups, days, recognition, boardMeta, trackedBoardInfo]);

  const expandAll = () => setCollapsed(new Set());
  const collapseAll = () => setCollapsed(new Set(sortedGroups.map((g) => g.key)));

  const [menu, setMenu] = useState<{
    rowId: string;
    name: string;
    /** 标记实际写入的跟踪板块 id */
    targetBoardIds: string[];
    left: number;
    top: number;
  } | null>(null);

  const openRecognitionMenu = useCallback(
    (row: GridRow, el: HTMLElement, point?: { x: number; y: number }) => {
      if (!canMarkRow(row)) return;
      const rect = el.getBoundingClientRect();
      const MENU_WIDTH = 148;
      const MENU_HEIGHT = 288;
      const anchorLeft = point ? point.x : rect.left;
      const anchorTop = point ? point.y : rect.top;
      const anchorBottom = point ? point.y : rect.bottom;
      const left = Math.max(
        8,
        Math.min(anchorLeft, window.innerWidth - MENU_WIDTH - 8)
      );
      const top =
        anchorBottom + MENU_HEIGHT > window.innerHeight
          ? Math.max(8, anchorTop - MENU_HEIGHT)
          : anchorBottom + 4;
      setMenu({
        rowId: row.id,
        name: row.displayName,
        targetBoardIds: markTargetBoardIds(row),
        left,
        top,
      });
    },
    [canMarkRow, markTargetBoardIds]
  );

  const handleStockContextMenu = useCallback(
    (row: GridRow, el: HTMLElement, point?: { x: number; y: number }) => {
      const drag = stockDragRef.current;
      // 正在拖动排序时不弹菜单；触控板双指 / Ctrl+点击会先触发一次
      // 左键 pointerdown 进入长按待机，需要清理掉否则会误判为拖动中
      if (drag?.lifted || drag?.moved) return;
      stockDragCleanupRef.current?.();
      stockDragCleanupRef.current = null;
      stockDragRef.current = null;
      setDraggingStock(null);
      // 部分浏览器右击后仍会补发 click，短暂抑制避免又触发左键提示
      suppressStockClickRef.current = true;
      window.setTimeout(() => {
        suppressStockClickRef.current = false;
      }, 300);
      openRecognitionMenu(row, el, point);
    },
    [openRecognitionMenu]
  );

  const pickRecognition = (value: Recognition | null) => {
    if (!menu) return;
    const { rowId, targetBoardIds } = menu;
    const separator = rowId.lastIndexOf("|");
    const thscode = separator >= 0 ? rowId.slice(separator + 1) : "";
    setRecognition((prev) => {
      const next = { ...prev };
      // 合并板块的行：成员板块的 key（实际存储）与视图行的 key（当前立即可见）一起更新
      for (const boardId of targetBoardIds) {
        const key = `${boardId}|${thscode}`;
        if (value) next[key] = value;
        else delete next[key];
      }
      if (value) next[rowId] = value;
      else delete next[rowId];
      return next;
    });
    setMenu(null);

    if (!canPersistRemote || !marksUserId || !thscode) return;
    try {
      const supabase = createClient();
      for (const boardId of targetBoardIds) {
        if (value) {
          void supabase
            .from("user_tracked_board_marks")
            .upsert(
              {
                tracked_board_id: boardId,
                thscode,
                mark: value,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "tracked_board_id,thscode" }
            )
            .then(({ error }) => {
              if (error) console.warn("[marks] 保存手动标记失败：", error.message);
            });
        } else {
          void supabase
            .from("user_tracked_board_marks")
            .delete()
            .eq("tracked_board_id", boardId)
            .eq("thscode", thscode)
            .then(({ error }) => {
              if (error) console.warn("[marks] 清除手动标记失败：", error.message);
            });
        }
      }
    } catch (error) {
      console.warn(
        "[marks] 标记写入异常：",
        error instanceof Error ? error.message : error
      );
    }
  };

  // 板块周期手填菜单（点击右侧日期列的阶段格触发）
  const [stageMenu, setStageMenu] = useState<{
    boardKey: string;
    date: string;
    label: string;
    left: number;
    top: number;
  } | null>(null);

  const openStageMenu = useCallback(
    (boardKey: string, date: string, el: HTMLElement, label: string) => {
      const rect = el.getBoundingClientRect();
      const MENU_WIDTH = 148;
      const MENU_HEIGHT = 300;
      const left = Math.max(
        8,
        Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)
      );
      const top =
        rect.bottom + MENU_HEIGHT > window.innerHeight
          ? Math.max(8, rect.top - MENU_HEIGHT)
          : rect.bottom + 4;
      setStageMenu({ boardKey, date, label, left, top });
    },
    []
  );

  const pickStage = (
    boardKey: string,
    date: string,
    value: ThemeStageLabel | null
  ) => {
    const targets = stageTargetKeys(boardKey);
    setStages((prev) => {
      const next = { ...prev };
      for (const key of targets) {
        const byDate = { ...(next[key] ?? {}) };
        if (value) byDate[date] = value;
        else delete byDate[date];
        if (Object.keys(byDate).length > 0) next[key] = byDate;
        else delete next[key];
      }
      return next;
    });
    setStageMenu(null);

    if (!canPersistRemote || !marksUserId || targets.length === 0) return;
    try {
      const supabase = createClient();
      if (value) {
        void supabase
          .from("user_tracked_board_stages")
          .upsert(
            targets.map((target) => ({
              tracked_board_id: target,
              trade_date: date,
              stage: value,
              updated_at: new Date().toISOString(),
            })),
            { onConflict: "tracked_board_id,trade_date" }
          )
          .then(({ error }) => {
            if (error) {
              console.warn("[stage] 保存板块周期失败：", error.message);
              markStageSyncFailed();
            } else {
              clearStageSyncFailed();
            }
          });
      } else {
        void supabase
          .from("user_tracked_board_stages")
          .delete()
          .in("tracked_board_id", targets)
          .eq("trade_date", date)
          .then(({ error }) => {
            if (error) {
              console.warn("[stage] 清除板块周期失败：", error.message);
              markStageSyncFailed();
            } else {
              clearStageSyncFailed();
            }
          });
      }
    } catch (error) {
      console.warn(
        "[stage] 板块周期写入异常：",
        error instanceof Error ? error.message : error
      );
      markStageSyncFailed();
    }
  };

  /** 将某板块当前可见行的新顺序写回完整行顺序（保留被筛选隐藏行的位置） */
  const updateStockOrder = (boardKey: string, visibleOrder: string[]) => {
    const baseRows = rows.filter((row) => row.themeName === boardKey);
    const currentCodes = orderRowsByUser(
      baseRows,
      stockOrderRef.current[boardKey]
    ).map((row) => row.thscode);
    const visibleSet = new Set(visibleOrder);
    const iterator = visibleOrder[Symbol.iterator]();
    const nextFull = currentCodes.map((code) => {
      if (!visibleSet.has(code)) return code;
      const next = iterator.next();
      return next.done ? code : next.value;
    });
    const next = { ...stockOrderRef.current, [boardKey]: nextFull };
    stockOrderRef.current = next;
    setStockOrder(next);
  };

  const persistStockOrder = async (
    boardKey: string,
    orderedCodes: string[]
  ) => {
    if (!canPersistRemote || !marksUserId || orderedCodes.length === 0) return;
    try {
      const supabase = createClient();
      const now = new Date().toISOString();
      const { error } = await supabase
        .from("user_tracked_board_stock_order")
        .upsert(
          orderedCodes.map((thscode, index) => ({
            tracked_board_id: boardKey,
            thscode,
            sort_index: index,
            updated_at: now,
          })),
          { onConflict: "tracked_board_id,thscode" }
        );
      if (error) console.warn("[stock-order] 保存股票排序失败：", error.message);
    } catch (error) {
      console.warn(
        "[stock-order] 股票排序写入异常：",
        error instanceof Error ? error.message : error
      );
    }
  };

  const [draggingStock, setDraggingStock] = useState<{
    boardKey: string;
    thscode: string;
  } | null>(null);
  const stockDragRef = useRef<{
    pointerId: number;
    boardKey: string;
    thscode: string;
    startX: number;
    startY: number;
    moved: boolean;
    lifted: boolean;
    visibleIds: string[];
  } | null>(null);

  const stockDragCleanupRef = useRef<(() => void) | null>(null);
  const stockPressTimerRef = useRef<number | null>(null);
  const suppressStockClickRef = useRef(false);

  const startStockDrag = (
    event: React.PointerEvent<HTMLElement>,
    boardKey: string,
    row: GridRow,
    visibleRows: GridRow[]
  ) => {
    if (!canEditBoard(boardKey)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    stockDragCleanupRef.current?.();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 不支持指针捕获时仍依赖 window 监听
    }
    stockDragRef.current = {
      pointerId: event.pointerId,
      boardKey,
      thscode: row.thscode,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lifted: false,
      visibleIds: visibleRows.map((item) => item.thscode),
    };

    const clearPressTimer = () => {
      if (stockPressTimerRef.current !== null) {
        window.clearTimeout(stockPressTimerRef.current);
        stockPressTimerRef.current = null;
      }
    };

    const cleanup = () => {
      clearPressTimer();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      stockDragCleanupRef.current = null;
    };

    /** 长按生效：行「浮动」起来，此后移动指针即可拖动排序 */
    const lift = () => {
      const drag = stockDragRef.current;
      if (!drag || drag.lifted) return;
      stockPressTimerRef.current = null;
      drag.lifted = true;
      setDraggingStock({ boardKey: drag.boardKey, thscode: drag.thscode });
      try {
        navigator.vibrate?.(8);
      } catch {
        // 不支持振动时忽略
      }
    };

    stockPressTimerRef.current = window.setTimeout(lift, STOCK_LONG_PRESS_MS);

    const onMove = (moveEvent: PointerEvent) => {
      const drag = stockDragRef.current;
      if (!drag || drag.pointerId !== moveEvent.pointerId) return;
      if (!drag.lifted) {
        // 长按尚未生效就移动：按普通点击/滚动处理，取消本次拖拽
        if (
          Math.abs(moveEvent.clientX - drag.startX) > STOCK_PRESS_MOVE_TOLERANCE ||
          Math.abs(moveEvent.clientY - drag.startY) > STOCK_PRESS_MOVE_TOLERANCE
        ) {
          cleanup();
          stockDragRef.current = null;
          suppressStockClickRef.current = true;
          window.setTimeout(() => {
            suppressStockClickRef.current = false;
          }, 80);
        }
        return;
      }
      if (!drag.moved) drag.moved = true;
      const rowElements = Array.from(
        document.querySelectorAll<HTMLElement>("[data-stock-board]")
      ).filter((el) => el.dataset.stockBoard === drag.boardKey);
      const others = rowElements.filter(
        (el) => el.dataset.stockThscode !== drag.thscode
      );
      let insertAt = others.length;
      for (let index = 0; index < others.length; index += 1) {
        const rect = others[index].getBoundingClientRect();
        if (moveEvent.clientY < rect.top + rect.height / 2) {
          insertAt = index;
          break;
        }
      }
      const nextIds = others
        .map((el) => el.dataset.stockThscode ?? "")
        .filter((code) => code !== "");
      nextIds.splice(insertAt, 0, drag.thscode);
      if (nextIds.join("\u0000") === drag.visibleIds.join("\u0000")) return;
      drag.visibleIds = nextIds;
      updateStockOrder(drag.boardKey, nextIds);
    };

    const onEnd = (endEvent: PointerEvent) => {
      const drag = stockDragRef.current;
      if (!drag || drag.pointerId !== endEvent.pointerId) return;
      cleanup();
      stockDragRef.current = null;
      setDraggingStock(null);
      if (!drag.lifted) return;
      // 已长按浮动：抑制这次抬起产生的 click，避免误开辨识度菜单
      suppressStockClickRef.current = true;
      window.setTimeout(() => {
        suppressStockClickRef.current = false;
      }, 80);
      if (!drag.moved) return;
      const ordered = stockOrderRef.current[drag.boardKey];
      if (ordered && ordered.length > 0) {
        persistStockOrder(drag.boardKey, ordered);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    stockDragCleanupRef.current = cleanup;
  };

  useEffect(() => {
    return () => stockDragCleanupRef.current?.();
  }, []);

  /** 更新左侧板块顺序（保留被筛选隐藏的板块位置，与股票排序一致） */
  const updateBoardOrder = (visibleOrder: string[]) => {
    const baseKeys =
      allSortedKeysRef.current.length > 0
        ? allSortedKeysRef.current
        : boardOrderRef.current;
    const visibleSet = new Set(visibleOrder);
    const iterator = visibleOrder[Symbol.iterator]();
    const nextFull = baseKeys.map((key) => {
      if (!visibleSet.has(key)) return key;
      const next = iterator.next();
      return next.done ? key : next.value;
    });
    boardOrderRef.current = nextFull;
    setBoardOrder(nextFull);
  };

  const persistBoardOrder = async (orderedKeys: string[]) => {
    if (!canPersistRemote || !marksUserId || orderedKeys.length === 0) return;
    try {
      const supabase = createClient();
      const now = new Date().toISOString();
      const { error } = await supabase
        .from("user_tracked_board_order")
        .upsert(
          orderedKeys.map((boardKey, index) => ({
            user_id: marksUserId,
            board_key: boardKey,
            sort_index: index,
            updated_at: now,
          })),
          { onConflict: "user_id,board_key" }
        );
      if (error) console.warn("[board-order] 保存板块排序失败：", error.message);
    } catch (error) {
      console.warn(
        "[board-order] 板块排序写入异常：",
        error instanceof Error ? error.message : error
      );
    }
  };

  const [draggingBoard, setDraggingBoard] = useState<string | null>(null);
  const boardDragRef = useRef<{
    pointerId: number;
    boardKey: string;
    startX: number;
    startY: number;
    moved: boolean;
    lifted: boolean;
    visibleIds: string[];
  } | null>(null);
  const boardDragCleanupRef = useRef<(() => void) | null>(null);
  const boardPressTimerRef = useRef<number | null>(null);
  const suppressBoardClickRef = useRef(false);

  /** 长按板块标题行后拖动：与股票行一致，长按生效前按普通点击处理 */
  const startBoardDrag = (
    event: React.PointerEvent<HTMLElement>,
    boardKey: string
  ) => {
    if (isDiscover) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest("[data-board-action]")) return;
    boardDragCleanupRef.current?.();
    const captureEl = event.currentTarget;
    const pointerId = event.pointerId;
    boardDragRef.current = {
      pointerId,
      boardKey,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lifted: false,
      visibleIds: [],
    };

    const clearPressTimer = () => {
      if (boardPressTimerRef.current !== null) {
        window.clearTimeout(boardPressTimerRef.current);
        boardPressTimerRef.current = null;
      }
    };

    const suppressClickBriefly = () => {
      suppressBoardClickRef.current = true;
      window.setTimeout(() => {
        suppressBoardClickRef.current = false;
      }, 80);
    };

    const cleanup = () => {
      clearPressTimer();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      boardDragCleanupRef.current = null;
    };

    const lift = () => {
      const drag = boardDragRef.current;
      if (!drag || drag.lifted) return;
      boardPressTimerRef.current = null;
      drag.lifted = true;
      try {
        captureEl.setPointerCapture(pointerId);
      } catch {
        // 不支持指针捕获时仍依赖 window 监听
      }
      setDraggingBoard(drag.boardKey);
      try {
        navigator.vibrate?.(8);
      } catch {
        // 不支持振动时忽略
      }
    };

    boardPressTimerRef.current = window.setTimeout(lift, STOCK_LONG_PRESS_MS);

    const onMove = (moveEvent: PointerEvent) => {
      const drag = boardDragRef.current;
      if (!drag || drag.pointerId !== moveEvent.pointerId) return;
      if (!drag.lifted) {
        if (
          Math.abs(moveEvent.clientX - drag.startX) > STOCK_PRESS_MOVE_TOLERANCE ||
          Math.abs(moveEvent.clientY - drag.startY) > STOCK_PRESS_MOVE_TOLERANCE
        ) {
          cleanup();
          boardDragRef.current = null;
          suppressClickBriefly();
        }
        return;
      }
      if (!drag.moved) drag.moved = true;
      const scrollEl = labelScrollRef.current;
      if (!scrollEl) return;
      const sections = Array.from(
        scrollEl.querySelectorAll<HTMLElement>("section[data-board-key]")
      );
      const others = sections.filter(
        (el) => el.dataset.boardKey !== drag.boardKey
      );
      let insertAt = others.length;
      for (let index = 0; index < others.length; index += 1) {
        const rect = others[index].getBoundingClientRect();
        if (moveEvent.clientY < rect.top + rect.height / 2) {
          insertAt = index;
          break;
        }
      }
      const nextIds = others
        .map((el) => el.dataset.boardKey ?? "")
        .filter((key) => key !== "");
      nextIds.splice(insertAt, 0, drag.boardKey);
      if (nextIds.join("\u0000") === drag.visibleIds.join("\u0000")) return;
      drag.visibleIds = nextIds;
      updateBoardOrder(nextIds);
    };

    const onEnd = (endEvent: PointerEvent) => {
      const drag = boardDragRef.current;
      if (!drag || drag.pointerId !== endEvent.pointerId) return;
      cleanup();
      boardDragRef.current = null;
      setDraggingBoard(null);
      if (!drag.lifted) return;
      // 已长按浮动：抑制这次抬起产生的 click，避免误触发折叠
      suppressClickBriefly();
      if (!drag.moved) return;
      const ordered = boardOrderRef.current;
      if (ordered.length > 0) persistBoardOrder(ordered);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    boardDragCleanupRef.current = cleanup;
  };

  useEffect(() => {
    return () => boardDragCleanupRef.current?.();
  }, []);

  /** 置顶 / 取消置顶：只对个人跟踪板块生效 */
  const toggleFavorite = (groupKey: string) => {
    if (!personalOn || isVirtualGroup(groupKey)) return;
    const wasFollowed = followedSet.has(groupKey);
    setFavorites((prev) =>
      wasFollowed
        ? prev.filter((key) => key !== groupKey)
        : [...new Set([...prev, groupKey])]
    );
    if (!wasFollowed) {
      // 置顶即移到自定义板块顺序最前并持久化
      const base =
        boardOrderRef.current.length > 0
          ? boardOrderRef.current
          : allSortedKeysRef.current;
      const next = [groupKey, ...base.filter((key) => key !== groupKey)];
      boardOrderRef.current = next;
      setBoardOrder(next);
      void persistBoardOrder(next);
    }
    onTogglePinBoard?.(groupKey, !wasFollowed);
  };

  /** 跟踪板块行右键菜单（调整股票 / 结束跟踪 / 恢复跟踪） */
  const [boardMenu, setBoardMenu] = useState<{
    boardKey: string;
    name: string;
    left: number;
    top: number;
  } | null>(null);

  const openBoardMenu = useCallback(
    (groupKey: string, name: string, event: React.MouseEvent<HTMLElement>) => {
      if (isDiscover || !personalOn || isVirtualGroup(groupKey)) return;
      event.preventDefault();
      event.stopPropagation();
      const MENU_WIDTH = 132;
      const MENU_HEIGHT = 96;
      const left = Math.max(
        8,
        Math.min(event.clientX, window.innerWidth - MENU_WIDTH - 8)
      );
      const top =
        event.clientY + MENU_HEIGHT > window.innerHeight
          ? Math.max(8, event.clientY - MENU_HEIGHT)
          : event.clientY;
      setBoardMenu({ boardKey: groupKey, name, left, top });
    },
    [isDiscover, personalOn, isVirtualGroup]
  );

  const dataWidth = columns.length * colWidth;

  const [labelWidth, setLabelWidth] = useState(LABEL_WIDTH_DEFAULT);
  const labelWidthRef = useRef(LABEL_WIDTH_DEFAULT);
  const labelResizeState = useRef<{
    startX: number;
    startWidth: number;
    pointerId: number;
  } | null>(null);
  const [resizingLabel, setResizingLabel] = useState(false);
  /** 鼠标悬停在哪个板块（左栏标签或右栏数据行）上，用于按需显示该板块的关注星标 */
  const [hoveredGroupKey, setHoveredGroupKey] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LABEL_WIDTH_STORAGE_KEY);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed)) {
        const width = clampLabelWidth(parsed);
        labelWidthRef.current = width;
        setLabelWidth(width);
      }
    } catch {
      // 本地宽度记录损坏时忽略，沿用默认值
    }
  }, []);

  const startLabelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    labelResizeState.current = {
      startX: event.clientX,
      startWidth: labelWidthRef.current,
      pointerId: event.pointerId,
    };
    setResizingLabel(true);
  };

  const moveLabelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = labelResizeState.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const next = clampLabelWidth(state.startWidth + event.clientX - state.startX);
    labelWidthRef.current = next;
    setLabelWidth(next);
  };

  const endLabelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = labelResizeState.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const el = event.currentTarget;
    if (el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    labelResizeState.current = null;
    setResizingLabel(false);
    try {
      window.localStorage.setItem(LABEL_WIDTH_STORAGE_KEY, String(labelWidthRef.current));
    } catch {
      // 隐私模式等无法写入时忽略
    }
  };

  const mainScrollRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const labelScrollRef = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);
  const pinnedToEnd = useRef(true);

  const onMainScroll = useCallback(() => {
    if (syncing.current) return;
    const main = mainScrollRef.current;
    if (!main) return;
    pinnedToEnd.current =
      main.scrollLeft >= main.scrollWidth - main.clientWidth - 2;
    syncing.current = true;
    if (headerScrollRef.current) {
      headerScrollRef.current.scrollLeft = main.scrollLeft;
    }
    if (labelScrollRef.current) {
      labelScrollRef.current.scrollTop = main.scrollTop;
    }
    syncing.current = false;
  }, []);

  const onHeaderScroll = useCallback(() => {
    if (syncing.current) return;
    const header = headerScrollRef.current;
    const main = mainScrollRef.current;
    if (!header || !main) return;
    syncing.current = true;
    main.scrollLeft = header.scrollLeft;
    syncing.current = false;
  }, []);

  const onLabelScroll = useCallback(() => {
    if (syncing.current) return;
    const labels = labelScrollRef.current;
    const main = mainScrollRef.current;
    if (!labels || !main) return;
    syncing.current = true;
    main.scrollTop = labels.scrollTop;
    syncing.current = false;
  }, []);

  // 选中项在筛选 / 折叠 / 数据变化后不再可见时自动关闭面板
  useEffect(() => {
    if (!selected) return;
    const exists = navItems.some(
      (item) =>
        item.boardKey === selected.boardKey &&
        item.row.thscode === selected.thscode
    );
    if (!exists) setSelected(null);
  }, [selected, navItems]);

  // 键盘导航：↑↓ 跨板块连续切换可见股票行，ESC 关闭面板 / 菜单
  useEffect(() => {
    if (!selected || !keyboardEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (event.key === "Escape") {
        if (menu) {
          setMenu(null);
          return;
        }
        if (stageMenu) {
          setStageMenu(null);
          return;
        }
        setSelected(null);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const current = navItems.findIndex(
        (item) =>
          item.boardKey === selected.boardKey &&
          item.row.thscode === selected.thscode
      );
      if (current < 0) return;
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(0, Math.min(navItems.length - 1, current + delta));
      if (next === current) return;
      const item = navItems[next];
      setSelected({ boardKey: item.boardKey, thscode: item.row.thscode });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected, keyboardEnabled, navItems, menu, stageMenu]);

  // 选中行保持在左栏可视区（只滚左栏容器，右侧日期网格经 onLabelScroll 同步）
  useEffect(() => {
    if (!selected) return;
    const container = labelScrollRef.current;
    if (!container) return;
    const rowEl = container.querySelector<HTMLElement>(
      `[data-stock-board="${CSS.escape(selected.boardKey)}"][data-stock-thscode="${CSS.escape(selected.thscode)}"]`
    );
    if (!rowEl) return;
    const containerRect = container.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    if (rowRect.top < containerRect.top) {
      container.scrollTop -= containerRect.top - rowRect.top;
    } else if (rowRect.bottom > containerRect.bottom) {
      container.scrollTop += rowRect.bottom - containerRect.bottom;
    }
  }, [selected]);

  // 鼠标按住拖动即可横向滑动，类似拖动滑块
  const dragState = useRef<{
    startX: number;
    startLeft: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  const onDragStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    const el = event.currentTarget;
    suppressClick.current = false;
    dragState.current = {
      startX: event.clientX,
      startLeft: el.scrollLeft,
      moved: false,
      pointerId: event.pointerId,
    };
    // 按下时不立即改变状态/捕获指针，避免干扰单元格（含周期阶段按钮）的 click；
    // 确认拖动超过阈值后才进入拖拽态并捕获指针
  };

  const onDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    if (!state.moved && Math.abs(dx) > 3) {
      state.moved = true;
      setDragging(true);
      // 确认是拖动后再捕获指针，避免干扰点击
      event.currentTarget.setPointerCapture(state.pointerId);
    }
    if (state.moved) {
      event.currentTarget.scrollLeft = state.startLeft - dx;
    }
  };

  const onDragEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
    suppressClick.current = dragState.current?.moved ?? false;
    dragState.current = null;
    setDragging(false);
  };

  const onClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const dragCursor = dragging ? "cursor-grabbing select-none" : "cursor-grab";

  // 刷新或切换时间范围后，自动滚动到最右（最靠近今天）
  useEffect(() => {
    const main = mainScrollRef.current;
    const header = headerScrollRef.current;
    if (!main) return;
    let second = 0;

    // 表头没有纵向滚动条，用右内边距补齐与数据区视口宽度差，保证列对齐
    const syncGutter = () => {
      const gutter = main.offsetWidth - main.clientWidth;
      if (header) {
        header.style.paddingRight = gutter > 0 ? `${gutter}px` : "";
      }
    };

    const scrollToEnd = () => {
      syncGutter();
      // 全景模式从最早一列开始展示，便于从周期起点看全貌；其余模式保持停在最新日期
      pinnedToEnd.current = viewMode !== "overview";
      main.scrollLeft = viewMode === "overview" ? 0 : main.scrollWidth;
    };

    const first = requestAnimationFrame(() => {
      scrollToEnd();
      // 等纵向滚动条出现后再校正一次
      second = requestAnimationFrame(scrollToEnd);
    });

    // 展开/折叠导致滚动条出现或消失时，若原本停在最右，则继续保持靠右
    const observer = new ResizeObserver(() => {
      syncGutter();
      if (pinnedToEnd.current) {
        main.scrollLeft = main.scrollWidth;
      }
    });
    observer.observe(main);

    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      observer.disconnect();
    };
  }, [dataWidth, viewMode]);

  const jumpToStart = useCallback(() => {
    const main = mainScrollRef.current;
    if (main) main.scrollLeft = 0;
  }, []);

  const jumpToLatest = useCallback(() => {
    const main = mainScrollRef.current;
    if (main) main.scrollLeft = main.scrollWidth;
  }, []);

  return (
    <div
      className={`relative flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-canvas ${
        resizingLabel ? "select-none" : ""
      }`}
    >
      <div className="flex min-w-0 flex-col">
      {/* 视图切换条：标准逐日详版 / 紧凑窄列 / 全景极窄色块列 + 最早最新跳转 */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-2 py-1.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-inkDim">视图</span>
          <div className="flex items-center gap-0.5 rounded-md border border-line p-0.5">
            {GRID_VIEW_MODE_OPTIONS.map((option) => {
              const active = viewMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onViewModeChange(option.id)}
                  aria-pressed={active}
                  title={option.title}
                  className={`rounded px-2 py-0.5 text-[11px] leading-4 transition-colors ${
                    active
                      ? "bg-accent/10 font-medium text-accent"
                      : "text-inkMuted hover:bg-surface hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
        {viewMode === "overview" ? (
          <span className="hidden text-[11px] text-inkDim md:inline">
            全景：一天一列极窄色块，一屏看更多交易日，悬停看明细
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={jumpToStart}
            title="跳到最早日期"
            className="rounded border border-line px-1.5 py-0.5 text-[11px] leading-4 text-inkMuted transition-colors hover:bg-surface hover:text-ink"
          >
            最早
          </button>
          <button
            type="button"
            onClick={jumpToLatest}
            title="跳到最新日期"
            className="rounded border border-line px-1.5 py-0.5 text-[11px] leading-4 text-inkMuted transition-colors hover:bg-surface hover:text-ink"
          >
            最新
          </button>
        </div>
      </div>

      {/* 夺权图：显示时撑起高度，整个表格随之下移 */}
      <div
        className={`grid shrink-0 transition-[grid-template-rows,opacity] duration-300 ease-out ${
          showPower ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
        aria-hidden={!showPower}
      >
        <div className="overflow-hidden">
          <PowerChart data={powerData} title="周期演变图" active={showPower} />
        </div>
      </div>

      {/* 表头行：左角 + 可横滑的日期 */}
      <div className="flex shrink-0 border-b border-line">
        <div
          className="relative flex shrink-0 items-center justify-between gap-2 border-r border-line bg-surface px-2 py-2.5 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)]"
          style={{ width: labelWidth, flex: `0 0 ${labelWidth}px` }}
        >
          <span className="text-[13px] font-medium text-inkMuted">板块 / 梯队</span>
          <span className="flex gap-1">
            <button
              type="button"
              onClick={expandAll}
              className="rounded px-1.5 py-0.5 text-[11px] text-inkMuted hover:bg-line hover:text-ink"
            >
              全开
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="rounded px-1.5 py-0.5 text-[11px] text-inkMuted hover:bg-line hover:text-ink"
            >
              全折
            </button>
          </span>
          <LabelResizeHandle
            onPointerDown={startLabelResize}
            onPointerMove={moveLabelResize}
            onPointerUp={endLabelResize}
            onPointerCancel={endLabelResize}
          />
        </div>
        <div
          ref={headerScrollRef}
          onScroll={onHeaderScroll}
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          onClickCapture={onClickCapture}
          className={`min-w-0 flex-1 overflow-x-auto overflow-y-hidden [-webkit-overflow-scrolling:touch] ${dragCursor}`}
          style={{ scrollbarWidth: "thin" }}
        >
          <div
            className="flex bg-surface/95"
            style={{ width: dataWidth, minWidth: dataWidth }}
          >
            {columns.map((column) => {
              const headerFlash = flashColumn?.date === column.key;
              return (
                <button
                  key={
                    headerFlash
                      ? `${column.key}-flash-${flashColumn.seq}`
                      : column.key
                  }
                  type="button"
                  onClick={() => flashColumnOf(column.key)}
                  title={`高亮 ${column.dates[0]} 整列`}
                  className={`relative shrink-0 border-r border-line/80 py-2 text-center transition-colors hover:bg-line/40 ${
                    headerFlash ? "col-flash" : ""
                  }`}
                  style={{ width: colWidth, flex: "0 0 auto" }}
                >
                <div
                  className={`font-medium text-ink ${
                    viewMode === "standard"
                      ? "text-[13px]"
                      : viewMode === "overview"
                        ? "whitespace-nowrap text-[9px]"
                        : "text-[11px]"
                  }`}
                >
                  {column.dateLabel}
                </div>
                <div
                  className={`text-inkMuted ${
                    viewMode === "standard"
                      ? "text-xs"
                      : viewMode === "overview"
                        ? "text-[9px]"
                        : "text-[10px]"
                  }`}
                >
                  {column.subLabel}
                </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 主体：左标签纵滑 + 右数据横纵滑 */}
      <div
        className={`flex min-h-0 flex-1 transition-[max-height] duration-300 ${
          showPower
            ? "max-h-[calc(100vh-32rem)]"
            : "max-h-[calc(100vh-10rem)]"
        }`}
      >
        {filter !== "all" && sortedGroups.length === 0 ? (
          <div className="flex-1 px-6 py-16 text-center">
            <p className="text-[15px] text-inkMuted">暂无辨识度标记</p>
            <p className="mt-2 text-[13px] text-inkDim">
              将筛选切回「全部」，点击股票即可标记总龙头 / 板块龙 / 卡位龙1～3。
            </p>
          </div>
        ) : (
          <>
        <div
          className="relative flex shrink-0 flex-col"
          style={{ width: labelWidth, flex: `0 0 ${labelWidth}px` }}
        >
        <div
          ref={labelScrollRef}
          onScroll={onLabelScroll}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto border-r border-line bg-canvas shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)] [-webkit-overflow-scrolling:touch]"
          style={{ scrollbarWidth: "none" }}
        >
          {sortedGroups.map((group, groupIndex) => {
            const isCollapsed = collapsed.has(group.key);
            const meta = metaForGroup(group.key);
            const info = trackedBoardInfo?.[group.key];
            const lc = lifecycleMap.get(group.key);
            const boardName = meta?.name ?? info?.sourceName ?? group.key;
            const startDate = meta?.startDate ?? info?.sourceStartDate ?? lc?.startDate;
            const groupedDate = meta?.groupedDate ?? info?.sourceGroupedDate;
            const followed = followedSet.has(group.key) || Boolean(info?.pinnedAt);
            const currentStage = personalOn ? latestStageForGroup(group.key) : undefined;
            const ended = isBoardEnded(group.key);
            const editable = canEditBoard(group.key);
            const isNew = isDiscover && Boolean(groupedDate && newGroupedDates.has(groupedDate));
            const systemCooling = systemCoolingSet.has(group.key);
            const trackedState = trackedSourceSet.has(group.key);
            const virtual = isVirtualGroup(group.key);
            const mergeGroup = mergeByGroupKey.get(mergeGroupKeyOf(group.key));
            const mergeMemberLabels = (mergeGroup?.boardKeys ?? []).map(
              (key) => trackedBoardInfo?.[key]?.sourceName ?? key
            );
            const boardKindTag = isCustomBoardKey(group.key)
              ? {
                  label: "自定义",
                  className: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
                }
              : isMergeBoardKey(group.key)
                ? {
                    label: "临时合并",
                    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                  }
                : null;
            const tooltip = `启动日：${startDate ?? "-"}；成组日：${groupedDate ?? startDate ?? "-"}${
              meta
                ? `；今日涨停 ${meta.latestCount} 家 · 最高 ${meta.latestMaxBoard} 板 · 活口 ${meta.latestAliveCount} · 封板率 ${Math.round(meta.latestSealRate * 100)}% · 跟踪 ${group.rows.length} 只`
                : ""
            }${
              meta && meta.prevCount !== undefined && meta.prevMaxBoard !== undefined
                ? `；较前一交易日：涨停 ${signedDelta(meta.latestCount - meta.prevCount)} · 最高板 ${maxBoardDeltaArrow(meta.latestMaxBoard - meta.prevMaxBoard)}`
                : ""
            }`;
            return (
              <section
                key={group.key}
                data-board-key={group.key}
                className={`border-b border-line/80 ${ended ? "opacity-75" : ""}`}
              >
                <div
                  className={`relative flex ${density.headHeightClass} items-stretch bg-surface/90 hover:bg-line/80 ${
                    isDiscover ? "" : "select-none"
                  } ${
                    draggingBoard === group.key
                      ? "z-30 cursor-grabbing bg-accent/15 ring-2 ring-inset ring-accent/70"
                      : ""
                  }`}
                  onMouseEnter={() => setHoveredGroupKey(group.key)}
                  onMouseLeave={() =>
                    setHoveredGroupKey((prev) => (prev === group.key ? null : prev))
                  }
                  onContextMenu={(event) => openBoardMenu(group.key, boardName, event)}
                  onPointerDown={
                    isDiscover
                      ? undefined
                      : (event) => startBoardDrag(event, group.key)
                  }
                >
                <button
                  type="button"
                  onClick={() => {
                    if (suppressBoardClickRef.current) {
                      suppressBoardClickRef.current = false;
                      return;
                    }
                    toggleTheme(group.key);
                  }}
                  className="flex h-full min-w-0 flex-1 flex-col justify-center gap-0.5 overflow-hidden px-2 pr-16 text-left"
                >
                    <span className="flex w-full min-w-0 items-start gap-1.5">
                      <span className="mt-0.5 shrink-0 text-[13px] text-inkMuted" aria-hidden>
                        {isCollapsed ? "▶" : "▼"}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1 gap-y-0.5">
                        <span
                          className="min-w-0 max-w-full truncate text-[15px] font-semibold leading-5 text-amber-800 dark:text-accent"
                          title={
                            isDiscover
                              ? tooltip
                              : `${tooltip}；长按拖动调整板块顺序`
                          }
                        >
                          {boardName}
                        </span>
                        {boardKindTag ? (
                          <span
                            className={`mt-0.5 shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${boardKindTag.className}`}
                          >
                            {boardKindTag.label}
                          </span>
                        ) : null}
                        {isNew ? (
                          <span className="mt-0.5 shrink-0 whitespace-nowrap rounded bg-accent/15 px-1 py-0.5 text-[10px] font-medium leading-none text-accent">
                            新
                          </span>
                        ) : null}
                        <span className="flex shrink-0 items-start gap-1">
                          {isDiscover ? (
                            <span
                              title={
                                systemCooling
                                  ? "连续 10 个交易日无新增成员股票"
                                  : "最近 10 个交易日内有新增成员股票"
                              }
                              className={`mt-0.5 shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${
                                systemCooling
                                  ? "bg-line text-inkMuted"
                                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              }`}
                            >
                              {systemCooling ? "冷却" : "热门"}
                            </span>
                          ) : (
                            <span
                              title={
                                info?.status === "ended"
                                  ? "可右键恢复跟踪"
                                  : info?.sourceEndDate
                                    ? "连续 10 个交易日无新增股票将自动停止跟踪，可在结束后恢复"
                                    : undefined
                              }
                              className={`mt-0.5 shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${
                                info?.status === "ended"
                                  ? "bg-line text-inkMuted"
                                  : info?.sourceEndDate
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              }`}
                            >
                              {info?.status === "ended"
                                ? info.endReason === "manual"
                                  ? "用户停止跟踪"
                                  : info.endReason === "inactive_10d"
                                    ? "自动停止跟踪"
                                    : "已结束跟踪"
                                : info?.sourceEndDate
                                  ? "原板块已结束"
                                  : "跟踪中"}
                            </span>
                          )}
                          {currentStage ? (
                            <span
                              className={`mt-0.5 shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[11px] font-medium leading-none ${STAGE_BADGE_CLASS[currentStage.stage]}`}
                              title={stageTooltip(currentStage.stage, currentStage.date, lc)}
                            >
                              {currentStage.stage}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </span>
                    {!density.showBoardMeta ? null : isDiscover ? (
                      <span
                        className="flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap pl-4 pr-2 text-[11px] leading-3 text-inkDim"
                        title={tooltip}
                      >
                        {meta ? (
                          <span
                            className={`shrink-0 font-medium ${
                              meta.rank < 3 ? "text-accent" : "text-inkDim"
                            }`}
                          >
                            #{meta.rank + 1}
                          </span>
                        ) : null}
                        <span className="shrink-0">·</span>
                        <span className="shrink-0">
                          涨停 {meta ? meta.latestCount : "-"}
                        </span>
                        {meta && meta.prevCount !== undefined ? (
                          <span
                            className={`shrink-0 ${deltaColorClass(
                              meta.latestCount - meta.prevCount
                            )}`}
                          >
                            ({signedDelta(meta.latestCount - meta.prevCount)})
                          </span>
                        ) : null}
                        <span className="shrink-0">·</span>
                        <span className="shrink-0">
                          最高 {meta ? `${meta.latestMaxBoard}板` : "-"}
                        </span>
                        {meta && meta.prevMaxBoard !== undefined ? (
                          <span
                            className={`shrink-0 ${deltaColorClass(
                              meta.latestMaxBoard - meta.prevMaxBoard
                            )}`}
                          >
                            ({maxBoardDeltaArrow(meta.latestMaxBoard - meta.prevMaxBoard)})
                          </span>
                        ) : null}
                        <span className="shrink-0">·</span>
                        <span className="min-w-0 truncate">
                          启动 {startDate ? shortDate(startDate) : "-"}
                        </span>
                      </span>
                    ) : (
                      <>
                        <span
                          className="truncate pl-4 pr-2 text-[10px] leading-3 text-inkDim"
                          title={tooltip}
                        >
                          {virtual
                            ? isCustomBoardKey(group.key)
                              ? `自定义合并板块 · 成员：${mergeMemberLabels.join("、")}`
                              : `临时合并自 ${mergeMemberLabels.length} 个跟踪板块 · 今日涨停 ${
                                  meta ? meta.latestCount : "-"
                                }`
                            : info?.status === "ended"
                              ? info.endReason === "inactive_10d"
                                ? `连续 10 个交易日无新增股票，系统自动停止跟踪 · 保留数据 · 来源：${info.sourceName}`
                                : info.endReason === "manual"
                                  ? `用户停止跟踪 · 保留数据 · 来源：${info.sourceName}`
                                  : `已结束跟踪 · 保留数据 · 来源：${info.sourceName}`
                              : info?.sourceEndDate
                                ? `原板块已结束 · 继续跟踪 · 来源：${info.sourceName}`
                                : `来源：板块发现 · ${info?.sourceName ?? meta?.name ?? boardName}`}
                        </span>
                        <span
                          className="truncate pl-4 pr-2 text-[10px] leading-3 text-inkDim"
                          title={tooltip}
                        >
                          {virtual
                            ? `股票 ${info?.autoCount ?? 0} · 今日涨停 ${
                                meta ? meta.latestCount : "-"
                              } · 最高 ${meta ? meta.latestMaxBoard : "-"}`
                            : `自动 ${info?.autoCount ?? 0} · 手动 ${info?.manualCount ?? 0} · 已移除 ${
                                info?.removedCount ?? 0
                              } · 今日涨停 ${meta ? meta.latestCount : "-"} · 最高 ${
                                meta ? meta.latestMaxBoard : "-"
                              }`}
                        </span>
                      </>
                    )}
                  </button>
                {isDiscover ? (
                  <button
                    type="button"
                    data-board-action
                    onClick={(event) => {
                      event.stopPropagation();
                      if (trackedState) onOpenTrackedBoard?.(group.key);
                      else onTrackBoard?.(group.key);
                    }}
                    className={`absolute right-1.5 top-1/2 -translate-y-1/2 shrink-0 whitespace-nowrap rounded border px-1.5 py-1 text-[10px] font-medium leading-none transition-colors ${
                      trackedState
                        ? "border-line text-inkMuted hover:bg-line/60"
                        : "border-accent/40 bg-accent/10 text-accent hover:bg-accent/15"
                    }`}
                  >
                    {trackedState ? "已跟踪" : "去跟踪"}
                  </button>
                ) : (
                  <>
                    {!virtual && info?.status !== "ended" ? (
                      <button
                        type="button"
                        data-board-action
                        onClick={(event) => {
                          event.stopPropagation();
                          onManageStocks?.(group.key);
                        }}
                        className="absolute bottom-1 right-1 shrink-0 whitespace-nowrap rounded border border-line px-1.5 py-0.5 text-[10px] leading-none text-inkMuted transition-colors hover:border-accent/40 hover:text-accent"
                      >
                        调整股票
                      </button>
                    ) : null}
                    {personalOn && !ended && !virtual ? (
                      <button
                        type="button"
                        data-board-action
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleFavorite(group.key);
                        }}
                        aria-pressed={followed}
                        aria-label={`${followed ? "取消置顶" : "置顶"} ${boardName}`}
                        title={followed ? "取消置顶" : "置顶显示"}
                        className={`absolute right-1 top-1 flex h-5 w-5 items-center justify-center transition-opacity ${
                          followed ? "text-amber-400" : "text-inkDim hover:text-amber-500"
                        } ${
                          hoveredGroupKey === group.key
                            ? "pointer-events-auto opacity-100"
                            : "pointer-events-none opacity-0 focus-visible:pointer-events-auto focus-visible:opacity-100"
                        }`}
                      >
                        <FollowStar followed={followed} />
                      </button>
                    ) : null}
                  </>
                )}
                </div>
                {!isCollapsed
                  ? group.rows.map((row, indexInGroup) => {
                      const mark = personalOn ? recognition[row.id] : undefined;
                      const isManual = !isDiscover && manualSet.has(row.id);
                      const isSelected =
                        selected?.boardKey === group.key &&
                        selected.thscode === row.thscode;
                      const isDragging =
                        draggingStock?.boardKey === group.key &&
                        draggingStock.thscode === row.thscode;
                      return (
                        <div
                          key={`${row.id}-label`}
                          data-stock-board={group.key}
                          data-stock-thscode={row.thscode}
                          onClick={() => {
                            if (suppressStockClickRef.current) {
                              suppressStockClickRef.current = false;
                              return;
                            }
                            setSelected({
                              boardKey: group.key,
                              thscode: row.thscode,
                            });
                          }}
                          onContextMenu={
                            canMarkRow(row)
                              ? (event) => {
                                  event.preventDefault();
                                  handleStockContextMenu(row, event.currentTarget, {
                                    x: event.clientX,
                                    y: event.clientY,
                                  });
                                }
                              : undefined
                          }
                          onPointerDown={
                            editable
                              ? (event) =>
                                  startStockDrag(event, group.key, row, group.rows)
                              : undefined
                          }
                          className={`group/row relative flex ${stockRowHeightClass} cursor-pointer select-none flex-col justify-center border-b border-line/40 ${
                            viewMode === "standard" ? "py-1" : "py-0"
                          } pl-9 pr-6 last:border-b-0 hover:bg-line/40 active:bg-line/50 ${
                            isDragging
                              ? "z-30 cursor-grabbing bg-accent/15 ring-2 ring-inset ring-accent/70"
                              : isSelected
                                ? "bg-accent/10 ring-1 ring-inset ring-accent/50"
                                : ""
                          }`}
                          title={
                            editable
                              ? `${row.displayName} ${row.thscode}（点击查看K线，右键标记辨识度，长按拖动调整顺序）`
                              : canMarkRow(row)
                                ? `${row.displayName} ${row.thscode}（点击查看K线，右键标记辨识度）`
                                : `${row.displayName} ${row.thscode}（点击查看K线）`
                          }
                        >
                          {isSelected ? (
                            <span
                              className="absolute inset-y-0 left-0 w-[3px] bg-accent"
                              aria-hidden
                            />
                          ) : null}
                          <div className="flex min-w-0 items-center gap-1 text-[13px] font-medium leading-5 text-ink">
                            <span className="truncate">{row.displayName}</span>
                            {isManual ? (
                              <span className="shrink-0 whitespace-nowrap rounded bg-line/60 px-1 py-0.5 text-[10px] font-normal leading-none text-inkDim">
                                手动
                              </span>
                            ) : null}
                            {mark ? (
                              <span
                                className={`shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium leading-none ${RECOGNITION_TAG_CLASS[mark]}`}
                              >
                                {mark}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] leading-4 text-inkDim">
                            {indexInGroup === 0 ? "龙头" : `第 ${indexInGroup + 1} 梯`} ·{" "}
                            {row.thscode.slice(0, 6)}
                          </div>
                          {editable ? (
                            <button
                              type="button"
                              aria-label={`长按拖动调整 ${row.displayName} 顺序`}
                              title="长按拖动调整顺序"
                              onClick={(event) => event.stopPropagation()}
                              onPointerDown={(event) => {
                                event.stopPropagation();
                                startStockDrag(event, group.key, row, group.rows);
                              }}
                              className={`absolute right-1 top-1/2 flex h-6 w-4 -translate-y-1/2 touch-none select-none items-center justify-center rounded transition-opacity [@media(hover:none)]:opacity-100 ${
                                draggingStock?.boardKey === group.key &&
                                draggingStock.thscode === row.thscode
                                  ? "cursor-grabbing bg-line/60 text-accent opacity-100"
                                  : "cursor-grab text-inkDim opacity-0 group-hover/row:opacity-100 hover:bg-line/60 hover:text-ink focus-visible:opacity-100"
                              }`}
                            >
                              <svg
                                viewBox="0 0 10 16"
                                className="h-3.5 w-3.5"
                                fill="currentColor"
                                aria-hidden
                              >
                                <circle cx="2" cy="3" r="1.3" />
                                <circle cx="8" cy="3" r="1.3" />
                                <circle cx="2" cy="8" r="1.3" />
                                <circle cx="8" cy="8" r="1.3" />
                                <circle cx="2" cy="13" r="1.3" />
                                <circle cx="8" cy="13" r="1.3" />
                              </svg>
                            </button>
                          ) : null}
                        </div>
                      );
                    })
                  : null}
                {groupIndex < sortedGroups.length - 1 ? (
                  <div className="h-4 bg-line/20" aria-hidden />
                ) : null}
              </section>
            );
          })}
        </div>
        <LabelResizeHandle
          onPointerDown={startLabelResize}
          onPointerMove={moveLabelResize}
          onPointerUp={endLabelResize}
          onPointerCancel={endLabelResize}
        />
        </div>

        <div
          ref={mainScrollRef}
          onScroll={onMainScroll}
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          onClickCapture={onClickCapture}
          className={`min-w-0 flex-1 overflow-auto [-webkit-overflow-scrolling:touch] ${dragCursor}`}
          role="region"
          aria-label="日期数据区，可横向滑动"
        >
          <div style={{ width: dataWidth, minWidth: dataWidth }}>
            {sortedGroups.map((group, groupIndex) => {
              const isCollapsed = collapsed.has(group.key);
              const editable = canEditBoard(group.key);
              const boardName =
                metaForGroup(group.key)?.name ??
                trackedBoardInfo?.[group.key]?.sourceName ??
                group.key;
              return (
                <section
                  key={group.key}
                  className="border-b border-line/80"
                >
                  <div className="flex bg-surface/20">
                    {columns.map((column) => {
                      const date = column.dates[0];
                      const stage = personalOn
                        ? stageForGroup(group.key, date)
                        : undefined;
                      const stageLabel = boardName;
                      const stageFlash = flashColumn?.date === date;
                      return (
                        <div
                          key={
                            stageFlash
                              ? `${column.key}-flash-${flashColumn.seq}`
                              : column.key
                          }
                          className={`relative shrink-0 border-r border-line/30 ${
                            stageFlash ? "col-flash" : ""
                          }`}
                          style={{ width: colWidth, flex: "0 0 auto" }}
                        >
                          {editable ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openStageMenu(
                                  group.key,
                                  date,
                                  event.currentTarget,
                                  stageLabel
                                );
                              }}
                              title={
                                stage
                                  ? `板块周期：${stage}（${date}），点击修改`
                                  : `点击填写 ${date} 板块周期`
                              }
                              className={`group flex ${density.headHeightClass} w-full items-center justify-center px-1 text-[11px] transition-colors ${
                                stage
                                  ? `${STAGE_CELL_CLASS[stage]} hover:brightness-95 dark:hover:brightness-110`
                                  : "text-inkDim hover:bg-line/40"
                              }`}
                            >
                              {stage ? (
                                <span
                                  className={`whitespace-nowrap font-semibold tracking-wide ${
                                    viewMode === "overview" ? "text-[9px]" : "text-xs"
                                  }`}
                                >
                                  {stage}
                                </span>
                              ) : isCollapsed ? (
                                "…"
                              ) : (
                                <span className="text-[13px] text-inkDim/0 transition-colors group-hover:text-inkDim/70">
                                  ＋
                                </span>
                              )}
                            </button>
                          ) : (
                            <div
                              title={
                                stage ? `板块周期：${stage}（${date}）` : undefined
                              }
                              className={`flex ${density.headHeightClass} w-full items-center justify-center px-1 text-[11px] ${
                                stage ? STAGE_CELL_CLASS[stage] : "text-inkDim"
                              }`}
                            >
                              {stage ? (
                                <span
                                  className={`whitespace-nowrap font-semibold tracking-wide ${
                                    viewMode === "overview" ? "text-[9px]" : "text-xs"
                                  }`}
                                >
                                  {stage}
                                </span>
                              ) : isCollapsed ? (
                                "…"
                              ) : null}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {!isCollapsed
                    ? group.rows.length > 0
                      ? group.rows.map((row) => (
                          <DataRow
                            key={row.id}
                            row={row}
                            columns={columns}
                            colWidth={colWidth}
                            viewMode={viewMode}
                            rowHeightClass={stockRowHeightClass}
                            flashColumn={flashColumn}
                            selected={
                              selected?.boardKey === group.key &&
                              selected.thscode === row.thscode
                            }
                            showSealDetail={mode !== "discover"}
                            onSelect={(target) =>
                              setSelected({ boardKey: group.key, thscode: target.thscode })
                            }
                            onContextMenu={canMarkRow(row) ? handleStockContextMenu : undefined}
                          />
                        ))
                      : mode === "tracked"
                        ? (
                            <div
                              className={`flex ${density.headHeightClass} items-center justify-center gap-3 border-b border-line/40 px-4 text-xs text-inkDim`}
                              style={{ width: dataWidth }}
                            >
                              <span>暂无跟踪股票，可调整股票或等待板块新增</span>
                              {!isVirtualGroup(group.key) &&
                              trackedBoardInfo?.[group.key]?.status !== "ended" ? (
                                <button
                                  type="button"
                                  onClick={() => onManageStocks?.(group.key)}
                                  className="rounded border border-line px-2 py-1 text-[11px] text-inkMuted hover:border-accent/40 hover:text-accent"
                                >
                                  调整股票
                                </button>
                              ) : null}
                            </div>
                          )
                        : null
                    : null}
                  {groupIndex < sortedGroups.length - 1 ? (
                    <div className="h-4 bg-line/20" aria-hidden />
                  ) : null}
                </section>
              );
            })}
          </div>
        </div>
          </>
        )}
      </div>

      {menu ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onPointerDown={() => setMenu(null)}
            onContextMenu={(event) => event.preventDefault()}
            aria-hidden
          />
          <div
            className="fixed z-50 w-[148px] overflow-hidden rounded-lg border border-line bg-surface p-1 shadow-xl"
            style={{ left: menu.left, top: menu.top }}
            role="menu"
            aria-label="标记辨识度"
          >
            <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-inkDim">
              <span>辨识度类型</span>
              {recognition[menu.rowId] ? (
                <span className="rounded bg-line px-1 py-0.5 text-[11px] font-normal text-inkMuted">
                  手动
                </span>
              ) : null}
            </div>
            <div className="truncate px-2 pb-1 text-[11px] text-inkDim/70">
              {menu.name}
            </div>
            {RECOGNITION_VALUES.map((option) => {
              const active = recognition[menu.rowId] === option;
              return (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => pickRecognition(option)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] ${
                    active
                      ? "bg-line/80 font-medium text-ink"
                      : "text-inkMuted hover:bg-line/60 hover:text-ink"
                  }`}
                >
                  {option}
                </button>
              );
            })}
            {recognition[menu.rowId] ? (
              <button
                type="button"
                onClick={() => pickRecognition(null)}
                className="mt-0.5 flex w-full items-center rounded px-2 py-1.5 text-left text-[13px] text-inkMuted hover:bg-line/60 hover:text-ink"
              >
                取消标签
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {boardMenu ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onPointerDown={() => setBoardMenu(null)}
            onContextMenu={(event) => event.preventDefault()}
            aria-hidden
          />
          <div
            className="fixed z-50 w-[132px] overflow-hidden rounded-lg border border-line bg-surface p-1 shadow-xl"
            style={{ left: boardMenu.left, top: boardMenu.top }}
            role="menu"
            aria-label="跟踪板块操作"
          >
            <div className="truncate px-2 pb-1 text-[11px] text-inkDim/70">
              {boardMenu.name}
            </div>
            {isBoardEnded(boardMenu.boardKey) ? (
              <button
                type="button"
                onClick={() => {
                  const key = boardMenu.boardKey;
                  setBoardMenu(null);
                  onRestoreBoard?.(key);
                }}
                className="flex w-full items-center rounded px-2 py-1.5 text-left text-[13px] text-inkMuted hover:bg-line/60 hover:text-ink"
              >
                恢复跟踪
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const key = boardMenu.boardKey;
                    setBoardMenu(null);
                    onManageStocks?.(key);
                  }}
                  className="flex w-full items-center rounded px-2 py-1.5 text-left text-[13px] text-inkMuted hover:bg-line/60 hover:text-ink"
                >
                  调整股票
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const key = boardMenu.boardKey;
                    setBoardMenu(null);
                    onEndBoard?.(key);
                  }}
                  className="flex w-full items-center rounded px-2 py-1.5 text-left text-[13px] text-red-500 hover:bg-red-500/10"
                >
                  结束跟踪
                </button>
              </>
            )}
          </div>
        </>
      ) : null}

      {stageMenu ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setStageMenu(null)}
            aria-hidden
          />
          <div
            className="fixed z-50 w-[148px] overflow-hidden rounded-lg border border-line bg-surface p-1 shadow-xl"
            style={{ left: stageMenu.left, top: stageMenu.top }}
            role="menu"
            aria-label="填写板块周期"
          >
            <div className="px-2 py-1 text-[11px] font-medium text-inkDim">
              板块周期
            </div>
            <div className="truncate px-2 pb-1 text-[11px] text-inkDim/70">
              {stageMenu.label} · {stageMenu.date}
            </div>
            {THEME_STAGES.map((option) => {
              const active =
                stageForGroup(stageMenu.boardKey, stageMenu.date) === option;
              return (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() =>
                    pickStage(stageMenu.boardKey, stageMenu.date, option)
                  }
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] ${
                    active
                      ? "bg-line/80 font-medium text-ink"
                      : "text-inkMuted hover:bg-line/60 hover:text-ink"
                  }`}
                >
                  <span
                    className={`inline-block h-2 w-2 shrink-0 rounded-full ${STAGE_DOT_CLASS[option]}`}
                    aria-hidden
                  />
                  {option}
                </button>
              );
            })}
            {stageForGroup(stageMenu.boardKey, stageMenu.date) ? (
              <button
                type="button"
                onClick={() =>
                  pickStage(stageMenu.boardKey, stageMenu.date, null)
                }
                className="mt-0.5 flex w-full items-center rounded px-2 py-1.5 text-left text-[13px] text-inkMuted hover:bg-line/60 hover:text-ink"
              >
                清除
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      </div>

      {selected && selectedItem ? (
        <aside
          className="absolute inset-y-0 right-0 z-30 flex flex-col border-l border-line bg-canvas shadow-[-10px_0_24px_-12px_rgba(0,0,0,0.35)]"
          style={{ left: labelWidth }}
          aria-label={`${selectedItem.row.displayName} 日K线图`}
        >
          <StockChart
            name={selectedItem.row.displayName}
            thscode={selected.thscode}
            boardName={metaForGroup(selected.boardKey)?.name ?? selected.boardKey}
            boardTag={null}
            recognition={recognition[boardRowId(selected.boardKey, selected.thscode)]}
            bars={selectedBars}
            index={selectedIndex}
            total={navItems.length}
            onClose={closeSelected}
          />
        </aside>
      ) : null}
    </div>
  );
}
