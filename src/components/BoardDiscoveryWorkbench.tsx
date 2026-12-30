"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { buildEchelonGrid } from "@/lib/echelon";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import {
  DEFAULT_TIME_RANGE_ID,
  filterTradingDays,
  loadTimeRangePreset,
  subscribeTimeRangePreset,
  type TimeRangePresetId,
} from "@/lib/date-range";
import {
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
} from "@/lib/theme-lifecycle";
import {
  createLocalTrackedBoard,
  loadLocalTrackedState,
} from "@/lib/tracked-boards";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import type {
  BoardRegistry,
  BoardStockRecord,
  StockDailyPrice,
} from "@/lib/types";

type Props = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  trackedSourceBoardKeys: string[];
  trackedBoardIdBySource: Record<string, string>;
  userId: string | null;
  /** 查看已跟踪板块：由 Tabs 容器切到跟踪 tab 并定位到该板块 */
  onViewTracked?: (boardId?: string) => void;
};

/** 板块发现：全局只读板块观察页，唯一写操作是「跟踪」创建 user_tracked_boards */
export function BoardDiscoveryWorkbench({
  registry,
  boardStocks,
  stockPricesByDay,
  trackedSourceBoardKeys,
  trackedBoardIdBySource,
  userId,
  onViewTracked,
}: Props) {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [showPower, setShowPower] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [localSourceKeys, setLocalSourceKeys] = useState<string[]>([]);
  const [localBoardIds, setLocalBoardIds] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [trackingKey, setTrackingKey] = useState<string | null>(null);
  const canPersist = Boolean(userId && isSupabaseConfigured());

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  useEffect(() => {
    if (canPersist) return;
    const state = loadLocalTrackedState();
    setLocalSourceKeys(state.boards.map((board) => board.sourceBoardKey));
    setLocalBoardIds(
      Object.fromEntries(state.boards.map((board) => [board.sourceBoardKey, board.id]))
    );
  }, [canPersist]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const mergedTrackedSourceKeys = useMemo(
    () => [...new Set([...trackedSourceBoardKeys, ...localSourceKeys])],
    [trackedSourceBoardKeys, localSourceKeys]
  );

  const mergedTrackedBoardIds = useMemo(
    () => ({ ...trackedBoardIdBySource, ...localBoardIds }),
    [trackedBoardIdBySource, localBoardIds]
  );

  const snapshot = useMemo(
    () =>
      buildSnapshotFromBoardData({
        registry,
        boardStocks,
        stockPricesByDay,
      }),
    [registry, boardStocks, stockPricesByDay]
  );

  const visibleDays = useMemo(
    () => filterTradingDays(snapshot.days, presetId),
    [snapshot.days, presetId]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(() => {
    const registryRecords = Object.values(registry);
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
  }, [registry, snapshot]);

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: snapshot.days,
        limitUpByDay: snapshot.limitUpByDay,
        limitDownByDay: snapshot.limitDownByDay,
        extraQuotesByDay: snapshot.extraQuotesByDay,
        boardStocks,
        boardRegistry: registry,
        stockPricesByDay,
      }),
    [snapshot, boardStocks, registry, stockPricesByDay]
  );

  const gridData = useMemo(() => {
    const visibleSet = new Set(visibleDays.map((day) => day.date));
    const windowStart = visibleDays[0]?.date ?? "";
    const windowEnd = visibleDays[visibleDays.length - 1]?.date ?? "";
    const trackedThemes = filterActiveThemesForWindow(
      lifecycles,
      windowStart,
      windowEnd
    );
    const text = keyword.trim().toLowerCase();
    const rows = fullGrid.rows
      .filter((row) => {
        if (!trackedThemes.has(row.themeName)) return false;
        if (!text) return true;
        const meta = snapshot.boardMeta?.[row.themeName];
        const name = (meta?.name ?? row.themeName).toLowerCase();
        return name.includes(text) || row.themeName.toLowerCase().includes(text);
      })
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
  }, [fullGrid, visibleDays, lifecycles, keyword, snapshot.boardMeta]);

  const handleTrackBoard = useCallback(
    async (sourceBoardKey: string) => {
      if (trackingKey) return;
      setError(null);
      setNotice(null);
      const record = registry[sourceBoardKey];
      if (!record) return;
      setTrackingKey(sourceBoardKey);
      try {
        if (canPersist && userId) {
          const supabase = createClient();
          const { data, error: rpcError } = await supabase.rpc("track_board", {
            p_source_board_key: sourceBoardKey,
          });
          if (rpcError) throw rpcError;
          const row = (Array.isArray(data) ? data[0] : data) as
            | { id?: string }
            | null;
          if (row?.id) {
            setLocalBoardIds((prev) => ({ ...prev, [sourceBoardKey]: row.id! }));
            // 跟踪后批量补齐自动股票历史缺口（失败不阻断，盘后任务会继续补）
            try {
              await fetch("/api/workbench/tracked/backfill-board", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ trackedBoardId: row.id }),
              });
            } catch {
              // 忽略回补失败，不影响跟踪状态
            }
          }
        } else {
          const board = createLocalTrackedBoard({
            registry,
            boardStocks,
            sourceBoardKey,
          });
          if (!board) return;
          setLocalBoardIds((prev) => ({ ...prev, [sourceBoardKey]: board.id }));
        }
        setLocalSourceKeys((prev) =>
          prev.includes(sourceBoardKey) ? prev : [...prev, sourceBoardKey]
        );
        setNotice(`已开始跟踪「${record.name}」，可在「板块跟踪」中查看`);
      } catch (err) {
        console.warn(
          "[discover] 创建跟踪板块失败：",
          err instanceof Error ? err.message : err
        );
        setError("跟踪失败，请稍后重试");
      } finally {
        setTrackingKey(null);
      }
    },
    [canPersist, userId, registry, boardStocks, trackingKey]
  );

  const handleOpenTrackedBoard = useCallback(
    (sourceBoardKey: string) => {
      const id =
        mergedTrackedBoardIds[sourceBoardKey] ??
        loadLocalTrackedState().boards.find(
          (board) => board.sourceBoardKey === sourceBoardKey
        )?.id;
      onViewTracked?.(id);
    },
    [mergedTrackedBoardIds, onViewTracked]
  );

  if (snapshot.days.length === 0) {
    return (
      <section className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
        <p className="text-sm text-ink">暂无盘后数据</p>
        <p className="mt-2 text-xs text-inkDim">
          请等待定时任务（/api/cron/daily）完成抓取与入库
        </p>
      </section>
    );
  }

  const latestDate = snapshot.days[snapshot.days.length - 1]?.date ?? "";

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPower((prev) => !prev)}
            aria-expanded={showPower}
            className={`rounded-md border px-2 py-1 text-xs leading-4 transition-colors ${
              showPower
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-line text-inkMuted hover:text-ink"
            }`}
          >
            {showPower ? "隐藏" : "显示"}
            周期演变图
          </button>
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索板块..."
            className="w-44 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
          />
          <span className="text-xs text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {latestDate}
          </span>
          {error ? (
            <span className="text-xs text-red-500">{error}</span>
          ) : null}
        </div>
        <span className="text-[11px] text-inkDim">
          板块发现只读观察；点击「去跟踪」自动建立股票池并同步行情
        </span>
      </div>

      {notice ? (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs leading-4 text-emerald-700 shadow-lg dark:text-emerald-300"
        >
          {notice}
        </div>
      ) : null}

      {gridData.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          {keyword.trim() ? (
            <>
              <p className="text-[15px] text-inkMuted">没有匹配的板块</p>
              <button
                type="button"
                onClick={() => setKeyword("")}
                className="mt-3 rounded-md border border-line px-3 py-1.5 text-xs text-inkMuted hover:text-ink"
              >
                清除搜索
              </button>
            </>
          ) : (
            <>
              <p className="text-[15px] text-inkMuted">
                当前时间范围内没有板块库跟踪数据
              </p>
              <p className="mt-2 text-[13px] text-inkDim">
                可调整顶部时间范围查看更早的板块。
              </p>
            </>
          )}
        </div>
      ) : (
        <EchelonGrid
          mode="discover"
          personalEnabled={false}
          data={gridData}
          themeLifecycles={lifecycles}
          boardMeta={snapshot.boardMeta}
          showPower={showPower}
          stockPricesByDay={stockPricesByDay}
          trackedSourceBoardKeys={mergedTrackedSourceKeys}
          onTrackBoard={handleTrackBoard}
          onOpenTrackedBoard={handleOpenTrackedBoard}
          keyboardEnabled
        />
      )}
    </div>
  );
}
