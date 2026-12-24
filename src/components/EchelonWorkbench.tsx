"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { BoardMergeDialog, type MergeCandidate } from "@/components/BoardMergeDialog";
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
  applyBoardMerges,
  createMergeGroupKey,
  MERGE_STORAGE_KEY,
  normalizeMergeGroups,
  remapRecognition,
  type BoardMergeGroup,
} from "@/lib/board-merge";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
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
  /** 当前用户的板块合并组（登录用户来自库，未登录来自 localStorage） */
  initialMerges?: BoardMergeGroup[];
  /** 当前用户特别关注的板块 key（登录用户来自库，未登录来自 localStorage） */
  initialFavorites?: string[];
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
  initialMerges,
  initialFavorites,
}: Props) {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [heightFilter, setHeightFilter] = useState<HeightFilter>("all");
  const [showPower, setShowPower] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merges, setMerges] = useState<BoardMergeGroup[]>(() => initialMerges ?? []);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  /** 登录用户合并配置落库；未登录（含开发跳过鉴权）落 localStorage */
  const canPersistMerges = Boolean(marksUserId && isSupabaseConfigured());

  useEffect(() => {
    if (canPersistMerges) return;
    try {
      const raw = window.localStorage.getItem(MERGE_STORAGE_KEY);
      if (!raw) return;
      const local = normalizeMergeGroups(JSON.parse(raw));
      if (local.length > 0) setMerges(local);
    } catch {
      // 本地合并配置损坏时忽略
    }
  }, [canPersistMerges]);

  useEffect(() => {
    if (canPersistMerges) return;
    try {
      window.localStorage.setItem(MERGE_STORAGE_KEY, JSON.stringify(merges));
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [merges, canPersistMerges]);

  const saveMerge = useCallback(
    (input: { name: string; boardKeys: string[] }) => {
      const boardKeys = [...new Set(input.boardKeys)];
      if (boardKeys.length < 2) return;
      const groupKey = createMergeGroupKey(boardKeys);
      const earliest = Object.values(boardRegistry ?? {})
        .filter((record) => boardKeys.includes(record.boardKey))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const group: BoardMergeGroup = {
        groupKey,
        name: input.name.trim() || earliest?.name || boardKeys[0],
        boardKeys,
      };
      setMerges((prev) => [
        ...prev.filter((item) => item.groupKey !== groupKey),
        group,
      ]);
      setMergeOpen(false);

      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        void supabase
          .from("user_board_merges")
          .upsert(
            {
              user_id: marksUserId,
              group_key: groupKey,
              name: group.name,
              board_keys: boardKeys,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id,group_key" }
          )
          .then(({ error }) => {
            if (error) console.warn("[merges] 保存板块合并失败：", error.message);
          });
      } catch (error) {
        console.warn(
          "[merges] 板块合并写入异常：",
          error instanceof Error ? error.message : error
        );
      }
    },
    [boardRegistry, canPersistMerges, marksUserId]
  );

  const deleteMerge = useCallback(
    (groupKey: string) => {
      setMerges((prev) => prev.filter((item) => item.groupKey !== groupKey));
      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        void supabase
          .from("user_board_merges")
          .delete()
          .eq("user_id", marksUserId)
          .eq("group_key", groupKey)
          .then(({ error }) => {
            if (error) console.warn("[merges] 解除板块合并失败：", error.message);
          });
      } catch (error) {
        console.warn(
          "[merges] 解除合并异常：",
          error instanceof Error ? error.message : error
        );
      }
    },
    [canPersistMerges, marksUserId]
  );

  /** 合并 = 纯视图变换：合成虚拟板块后按同一口径重算，网格/排序/周期图天然一致 */
  const merged = useMemo(
    () =>
      applyBoardMerges({
        registry: boardRegistry ?? {},
        boardStocks: boardStocks ?? [],
        merges,
      }),
    [boardRegistry, boardStocks, merges]
  );
  const hasMerge = merged.merges.length > 0;

  const viewSnapshot = useMemo(() => {
    if (!hasMerge) return snapshot;
    const next = buildSnapshotFromBoardData({
      registry: merged.registry,
      boardStocks: merged.boardStocks,
      stockPricesByDay: stockPricesByDay ?? {},
    });
    return next.days.length > 0 ? next : snapshot;
  }, [hasMerge, merged, snapshot, stockPricesByDay]);

  const viewRegistry = hasMerge ? merged.registry : boardRegistry;
  const viewStocks = hasMerge ? merged.boardStocks : boardStocks;
  const viewMarks = useMemo(
    () => (hasMerge ? remapRecognition(initialMarks, merged.aliasByBoardKey) : initialMarks),
    [hasMerge, initialMarks, merged]
  );
  const viewAutoMarks = useMemo(
    () => (hasMerge ? remapRecognition(autoMarks, merged.aliasByBoardKey) : autoMarks),
    [hasMerge, autoMarks, merged]
  );

  const visibleDays = useMemo(
    () => filterTradingDays(viewSnapshot.days, presetId),
    [viewSnapshot.days, presetId]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(() => {
    const registryRecords = Object.values(viewRegistry ?? {});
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
    return computeThemeLifecycles(viewSnapshot);
  }, [viewRegistry, viewSnapshot]);
  /** 阶段优先用融合产物（数据驱动），缺失时回退按跟踪天数的映射 */
  const themeStages = useMemo<Map<string, Map<string, ThemeStageLabel>>>(() => {
    if (viewSnapshot.boardStages) {
      const result = new Map<string, Map<string, ThemeStageLabel>>();
      for (const [board, byDate] of Object.entries(viewSnapshot.boardStages)) {
        result.set(board, new Map(Object.entries(byDate)));
      }
      return result;
    }
    return buildThemeStageMap(lifecycles, viewSnapshot.days);
  }, [viewSnapshot.boardStages, lifecycles, viewSnapshot.days]);

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: viewSnapshot.days,
        limitUpByDay: viewSnapshot.limitUpByDay,
        limitDownByDay: viewSnapshot.limitDownByDay,
        extraQuotesByDay: viewSnapshot.extraQuotesByDay,
        boardStocks: viewStocks,
        boardRegistry: viewRegistry,
        stockPricesByDay,
      }),
    [viewSnapshot, viewStocks, viewRegistry, stockPricesByDay]
  );

  const activeTheme = theme;

  /** 可见时间范围内每个板块的最高连板高度 */
  const maxBoardByTheme = useMemo(() => {
    const map = new Map<string, number>();
    for (const day of visibleDays) {
      for (const item of viewSnapshot.limitUpByDay[day.date] ?? []) {
        const name = item.limit_up_reason?.trim() || "未分类";
        const cnt = item.continue_day_cnt;
        if (cnt > (map.get(name) ?? 0)) map.set(name, cnt);
      }
    }
    return map;
  }, [viewSnapshot.limitUpByDay, visibleDays]);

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

  /** 板块展示名（分词 · 创建日期），合并弹窗与网格标注共用 */
  const boardLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [key, record] of Object.entries(boardRegistry ?? {})) {
      map[key] = formatBoardLabel(record) || record.name;
    }
    return map;
  }, [boardRegistry]);

  /** 可参与合并的板块：按原始板块排序展示，已合并的板块需先解除 */
  const mergeCandidates = useMemo<MergeCandidate[]>(() => {
    const mergedKeys = new Set(merges.flatMap((item) => item.boardKeys));
    const order = snapshot.boardOrder ?? Object.keys(boardRegistry ?? {});
    return order
      .filter((key) => boardRegistry?.[key] && !mergedKeys.has(key))
      .map((key) => ({
        boardKey: key,
        label: boardLabels[key] ?? key,
        latestCount: snapshot.boardMeta?.[key]?.latestCount ?? 0,
      }));
  }, [merges, snapshot.boardOrder, snapshot.boardMeta, boardRegistry, boardLabels]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {theme ? (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p className="text-inkMuted">
            当前筛选板块：
            <span className="font-medium text-accent">
              {formatBoardLabel(viewSnapshot.boardMeta?.[theme]) || theme}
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
          <button
            type="button"
            onClick={() => setMergeOpen(true)}
            aria-haspopup="dialog"
            title="按自己的理解把多个板块合成一个：只影响本人视图，底层板块不变"
            className={`rounded-md border px-2 py-1 text-[11px] leading-4 transition-colors ${
              hasMerge
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-line text-inkMuted hover:text-ink"
            }`}
          >
            合并板块{hasMerge ? `（${merges.length}）` : ""}
          </button>
          <span className="text-[11px] text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {viewSnapshot.days[viewSnapshot.days.length - 1]?.date ?? ""}
          </span>
          {viewSnapshot.boardMeta ? (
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
              : viewSnapshot.boardMeta
                ? "当前时间范围内没有板块库跟踪数据"
                : "当前条件下没有符合条件的板块"}
          </p>
          <p className="mt-2 text-xs text-inkDim">
            {viewSnapshot.boardMeta ? (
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
          // 合并组变化即视为换了一套视图：重建网格，让标记/折叠状态按合并后的 key 重新初始化
          key={[...merged.merges.map((item) => item.groupKey)].sort().join(";") || "none"}
          data={gridData}
          themeLifecycles={lifecycles}
          themeStages={themeStages}
          boardOrder={viewSnapshot.boardOrder}
          boardMeta={viewSnapshot.boardMeta}
          filter={filter}
          showPower={showPower}
          initialMarks={viewMarks}
          autoMarks={viewAutoMarks}
          marksUserId={marksUserId}
          merges={merges}
          initialFavorites={initialFavorites}
        />
      )}

      {mergeOpen ? (
        <BoardMergeDialog
          merges={merges}
          candidates={mergeCandidates}
          boardLabels={boardLabels}
          onClose={() => setMergeOpen(false)}
          onSubmit={saveMerge}
          onDelete={deleteMerge}
        />
      ) : null}
    </div>
  );
}
