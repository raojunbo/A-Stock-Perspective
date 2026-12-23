"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { buildEchelonGrid } from "@/lib/echelon";
import {
  DEFAULT_TIME_RANGE_ID,
  filterTradingDays,
  loadTimeRangePreset,
  subscribeTimeRangePreset,
  type TimeRangePresetId,
} from "@/lib/date-range";
import { formatBoardLabel } from "@/lib/board-label";
import {
  buildThemeStageMap,
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
  type ThemeStageLabel,
} from "@/lib/theme-lifecycle";
import type {
  BoardRegistry,
  BoardStockRecord,
  MarketSnapshot,
  Recognition,
  StockDailyPrice,
} from "@/lib/types";

type Props = {
  snapshot: MarketSnapshot;
  theme?: string;
  boardStocks?: BoardStockRecord[];
  boardRegistry?: BoardRegistry;
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
  initialMarks?: Record<string, Recognition>;
  autoMarks?: Record<string, Recognition>;
  marksUserId?: string | null;
};

type FilterMode = "all" | "recognition" | "branch";
/** 按板块内最高连板筛选 */
type HeightFilter = "all" | "le2" | "le3" | "ge3";

const HEIGHT_OPTIONS: { id: HeightFilter; label: string }[] = [
  { id: "all", label: "不限" },
  { id: "le2", label: "2板内" },
  { id: "le3", label: "3板内" },
  { id: "ge3", label: "3板以上" },
];

function matchHeight(maxBoard: number, filter: HeightFilter): boolean {
  if (filter === "le2") return maxBoard <= 2;
  if (filter === "le3") return maxBoard <= 3;
  if (filter === "ge3") return maxBoard >= 3;
  return true;
}

const FILTER_OPTIONS: { id: FilterMode; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "recognition", label: "辨识度" },
  { id: "branch", label: "分支龙头" },
];


export function EchelonWorkbench({
  snapshot,
  theme,
  boardStocks,
  boardRegistry,
  stockPricesByDay,
  initialMarks,
  autoMarks,
  marksUserId,
}: Props) {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [heightFilter, setHeightFilter] = useState<HeightFilter>("all");
  const [showPower, setShowPower] = useState(false);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  const visibleDays = useMemo(
    () => filterTradingDays(snapshot.days, presetId),
    [snapshot.days, presetId]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(() => {
    const registryRecords = Object.values(boardRegistry ?? {});
    if (registryRecords.length > 0) {
      return registryRecords
        .map((record) => ({
          reason: record.boardKey,
          status: (record.endDate ? "ended" : "active") as "active" | "ended",
          startDate: record.startDate,
          endDate: record.endDate ?? undefined,
        }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
    }
    return computeThemeLifecycles(snapshot);
  }, [boardRegistry, snapshot]);
  /** 阶段优先用融合产物（数据驱动），缺失时回退按跟踪天数的映射 */
  const themeStages = useMemo<Map<string, Map<string, ThemeStageLabel>>>(() => {
    if (snapshot.boardStages) {
      const result = new Map<string, Map<string, ThemeStageLabel>>();
      for (const [board, byDate] of Object.entries(snapshot.boardStages)) {
        result.set(board, new Map(Object.entries(byDate)));
      }
      return result;
    }
    return buildThemeStageMap(lifecycles, snapshot.days);
  }, [snapshot.boardStages, lifecycles, snapshot.days]);

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: snapshot.days,
        limitUpByDay: snapshot.limitUpByDay,
        limitDownByDay: snapshot.limitDownByDay,
        extraQuotesByDay: snapshot.extraQuotesByDay,
        boardStocks,
        boardRegistry,
        stockPricesByDay,
      }),
    [snapshot, boardStocks, boardRegistry, stockPricesByDay]
  );

  const activeTheme = theme;

  /** 可见时间范围内每个板块的最高连板高度 */
  const maxBoardByTheme = useMemo(() => {
    const map = new Map<string, number>();
    for (const day of visibleDays) {
      for (const item of snapshot.limitUpByDay[day.date] ?? []) {
        const name = item.limit_up_reason?.trim() || "未分类";
        const cnt = item.continue_day_cnt;
        if (cnt > (map.get(name) ?? 0)) map.set(name, cnt);
      }
    }
    return map;
  }, [snapshot.limitUpByDay, visibleDays]);

  const gridData = useMemo(() => {
    const visibleSet = new Set(visibleDays.map((d) => d.date));
    const windowStart = visibleDays[0]?.date ?? "";
    const windowEnd = visibleDays[visibleDays.length - 1]?.date ?? "";
    const trackedThemes = filterActiveThemesForWindow(
      lifecycles,
      windowStart,
      windowEnd
    );
    const rows = fullGrid.rows
      .filter(
        (row) =>
          trackedThemes.has(row.themeName) &&
          (!activeTheme || row.themeName === activeTheme) &&
          matchHeight(maxBoardByTheme.get(row.themeName) ?? 1, heightFilter)
      )
      .map((row) => {
        const cells: typeof row.cells = {};
        for (const [date, cell] of Object.entries(row.cells)) {
          if (!visibleSet.has(date)) continue;
          if (!findThemeLifecycleOnDate(lifecycles, row.themeName, date)) continue;
          cells[date] = cell;
        }
        return { ...row, cells };
      })
      .filter((row) => Object.keys(row.cells).length > 0);

    return { days: visibleDays, rows };
  }, [fullGrid, visibleDays, lifecycles, activeTheme, maxBoardByTheme, heightFilter]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {theme ? (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p className="text-inkMuted">
            当前筛选板块：
            <span className="font-medium text-accent">
              {formatBoardLabel(snapshot.boardMeta?.[theme]) || theme}
            </span>
          </p>
          <div className="flex gap-4">
            <Link href="/workbench/echelon" className="text-accent hover:text-accent/80">
              清除筛选
            </Link>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink">视角</span>
          <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5">
            <button
              type="button"
              aria-pressed
              className="rounded bg-accent px-2.5 py-1 text-xs font-medium leading-4 text-onAccent"
            >
              板块视角
            </button>
          </div>

          <span className="text-xs font-medium text-ink" title="按板块内最高连板筛选，其他板块不显示">
            高度
          </span>
          <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5">
            {HEIGHT_OPTIONS.map((option) => {
              const active = heightFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setHeightFilter(option.id)}
                  aria-pressed={active}
                  className={`rounded px-2 py-1 text-[11px] leading-4 transition-colors ${
                    active
                      ? "bg-accent/10 font-medium text-accent"
                      : "text-inkMuted hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowPower((prev) => !prev)}
            aria-expanded={showPower}
            className={`rounded-md border px-2 py-1 text-[11px] leading-4 transition-colors ${
              showPower
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-line text-inkMuted hover:text-ink"
            }`}
          >
            {showPower ? "隐藏" : "显示"}
            周期演变图
          </button>
          <span className="text-[11px] text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {snapshot.days[snapshot.days.length - 1]?.date ?? ""}
          </span>
          {snapshot.boardMeta ? (
            <span
              className="text-[11px] text-inkDim"
              title="涨停原因板块库：涨停原因拆词聚类至少 4 家成组后入册，按龙头回撤 50% 结束跟踪；同名实例按创建日期区分；成员入池后持续跟踪每日行情"
            >
              涨停原因板块库
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-inkDim">筛选</span>
          <div className="flex items-center gap-0.5">
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setFilter(option.id)}
                  aria-pressed={active}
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
      </div>

      {gridData.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-sm text-inkMuted">
            {activeTheme
              ? "当前时间范围内无该板块跟踪数据"
              : snapshot.boardMeta
                ? "当前时间范围内没有板块库跟踪数据"
                : "当前条件下没有符合条件的板块"}
          </p>
          <p className="mt-2 text-xs text-inkDim">
            {snapshot.boardMeta ? (
              "涨停原因拆词聚类至少 4 家才成组入册；成员入池后持续跟踪每日行情，可按高度/标记筛选，可在分词台账查看每日拆词明细。"
            ) : (
              <>
                可调整可见时间范围或高度筛选{activeTheme ? "，" : "，或"}
                <Link href="/workbench/echelon" className="ml-1 text-accent hover:text-accent/80">
                  清除筛选查看全部板块
                </Link>
                。
              </>
            )}
          </p>
        </div>
      ) : (
        <EchelonGrid
          data={gridData}
          themeLifecycles={lifecycles}
          themeStages={themeStages}
          boardOrder={snapshot.boardOrder}
          boardMeta={snapshot.boardMeta}
          filter={filter}
          showPower={showPower}
          initialMarks={initialMarks}
          autoMarks={autoMarks}
          marksUserId={marksUserId}
        />
      )}
    </div>
  );
}
