"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { MarketSentimentBar } from "@/components/workbench/MarketSentimentBar";
import { buildEchelonGrid } from "@/lib/echelon";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import {
  DEFAULT_GRID_VIEW_MODE,
  loadGridViewMode,
  setGridViewMode,
  subscribeGridViewMode,
  type GridViewMode,
} from "@/lib/grid-view";
import { MonthCalendarPicker } from "@/components/workbench/MonthCalendarPicker";
import {
  currentShanghaiMonth,
  listDiscoverMonths,
  sliceDiscoverMonthData,
  type DiscoverMonthData,
} from "@/lib/boards/discover-month";
import {
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
} from "@/lib/theme-lifecycle";
import {
  createLocalTrackedBoard,
  loadLocalTrackedState,
  shanghaiDateOf,
} from "@/lib/tracked-boards";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { loadDiscoverMonthDataAction } from "@/app/workbench/tabs-actions";
import type {
  BoardRegistry,
  BoardStockRecord,
  MarketDailyStat,
  StockDailyPrice,
} from "@/lib/types";

type Props = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  /** 全市场每日情绪统计（trade_date -> 统计） */
  marketStatsByDay: Record<string, MarketDailyStat>;
  /** 行情表最早交易日：用于限定可选月份范围 */
  earliestTradeDate?: string | null;
  trackedSourceBoardKeys: string[];
  trackedBoardIdBySource: Record<string, string>;
  userId: string | null;
  /** 查看已跟踪板块：由 Tabs 容器切到跟踪 tab 并定位到该板块 */
  onViewTracked?: (boardId?: string) => void;
};

/** 板块发现：全局只读板块观察页，按成组月份查看，唯一写操作是「跟踪」创建 user_tracked_boards */
export function BoardDiscoveryWorkbench({
  registry,
  boardStocks,
  stockPricesByDay,
  marketStatsByDay,
  earliestTradeDate,
  trackedSourceBoardKeys,
  trackedBoardIdBySource,
  userId,
  onViewTracked,
}: Props) {
  const [showPower, setShowPower] = useState(false);
  const [viewMode, setViewMode] = useState<GridViewMode>(DEFAULT_GRID_VIEW_MODE);
  const [keyword, setKeyword] = useState("");
  const [localSourceKeys, setLocalSourceKeys] = useState<string[]>([]);
  const [localBoardIds, setLocalBoardIds] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [trackingKey, setTrackingKey] = useState<string | null>(null);
  const canPersist = Boolean(userId && isSupabaseConfigured());

  const latestMonth = useMemo(() => {
    const dates = Object.keys(stockPricesByDay).sort();
    return dates.length > 0 ? dates[dates.length - 1].slice(0, 7) : null;
  }, [stockPricesByDay]);

  // 默认本月；本月尚无行情时（如月初/假期）回退到最新有数据的月份
  const initialMonth = useMemo(() => {
    const current = currentShanghaiMonth();
    return latestMonth && current > latestMonth ? latestMonth : current;
  }, [latestMonth]);

  const monthOptions = useMemo(
    () =>
      listDiscoverMonths({
        registry,
        earliestMonth: earliestTradeDate?.slice(0, 7) ?? null,
        currentMonth: initialMonth,
      }),
    [registry, earliestTradeDate, initialMonth]
  );

  const initialMonthData = useMemo(
    () =>
      sliceDiscoverMonthData({
        month: initialMonth,
        registry,
        boardStocks,
        stockPricesByDay,
        marketStatsByDay,
      }),
    [initialMonth, registry, boardStocks, stockPricesByDay, marketStatsByDay]
  );

  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [monthData, setMonthData] = useState<DiscoverMonthData>(initialMonthData);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const monthCacheRef = useRef<Record<string, DiscoverMonthData>>({});
  const monthRequestRef = useRef(0);

  const handleMonthChange = useCallback(
    async (nextMonth: string) => {
      if (nextMonth === selectedMonth) return;
      setError(null);
      setSelectedMonth(nextMonth);
      const requestId = ++monthRequestRef.current;
      const cached =
        monthCacheRef.current[nextMonth] ??
        (nextMonth === initialMonth ? initialMonthData : null);
      if (cached) {
        setLoadingMonth(false);
        setMonthData(cached);
        return;
      }
      setLoadingMonth(true);
      try {
        const next = await loadDiscoverMonthDataAction(nextMonth);
        if (requestId !== monthRequestRef.current) return;
        monthCacheRef.current[nextMonth] = next;
        setMonthData(next);
      } catch (err) {
        if (requestId !== monthRequestRef.current) return;
        console.warn(
          "[discover] 加载月份数据失败：",
          err instanceof Error ? err.message : err
        );
        setSelectedMonth(monthData.month);
        setError("加载该月份数据失败，请稍后重试");
      } finally {
        if (requestId === monthRequestRef.current) setLoadingMonth(false);
      }
    },
    [selectedMonth, initialMonth, initialMonthData, monthData.month]
  );

  // 网格视图模式：读取本地偏好并订阅变化，与板块跟踪页同步
  useEffect(() => {
    setViewMode(loadGridViewMode());
    return subscribeGridViewMode(setViewMode);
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
        registry: monthData.registry,
        boardStocks: monthData.boardStocks,
        stockPricesByDay: monthData.stockPricesByDay,
      }),
    [monthData]
  );

  const visibleDays = useMemo(
    () => snapshot.days.filter((day) => day.date.startsWith(monthData.month)),
    [snapshot.days, monthData.month]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(() => {
    const registryRecords = Object.values(monthData.registry);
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
  }, [monthData.registry, snapshot]);

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: snapshot.days,
        limitUpByDay: snapshot.limitUpByDay,
        limitDownByDay: snapshot.limitDownByDay,
        extraQuotesByDay: snapshot.extraQuotesByDay,
        boardStocks: monthData.boardStocks,
        boardRegistry: monthData.registry,
        stockPricesByDay: monthData.stockPricesByDay,
      }),
    [snapshot, monthData]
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

  // 系统板块活跃度：最近 10 个交易日内有新增成员股票为热门，否则为冷却
  const systemCoolingBoardKeys = useMemo(() => {
    const dates = Object.keys(stockPricesByDay)
      .filter((date) => Object.keys(stockPricesByDay[date] ?? {}).length > 0)
      .sort();
    if (dates.length <= 10) return [];
    const cutoff = dates[dates.length - 1 - 10];
    const boardHasStocks = new Set<string>();
    const lastAddedByBoard: Record<string, string> = {};
    for (const stock of monthData.boardStocks) {
      boardHasStocks.add(stock.boardKey);
      if (!stock.createdAt) continue;
      const date = shanghaiDateOf(stock.createdAt);
      if (!date) continue;
      const prev = lastAddedByBoard[stock.boardKey];
      if (!prev || date > prev) lastAddedByBoard[stock.boardKey] = date;
    }
    return Object.keys(monthData.registry).filter((key) => {
      if (!boardHasStocks.has(key)) return true;
      const lastAdded = lastAddedByBoard[key];
      if (!lastAdded) return false;
      return lastAdded <= cutoff;
    });
  }, [stockPricesByDay, monthData.boardStocks, monthData.registry]);

  const handleTrackBoard = useCallback(
    async (sourceBoardKey: string) => {
      if (trackingKey) return;
      setError(null);
      setNotice(null);
      const record = monthData.registry[sourceBoardKey];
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
            registry: monthData.registry,
            boardStocks: monthData.boardStocks,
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
    [canPersist, userId, monthData, trackingKey]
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

  const latestDate = visibleDays[visibleDays.length - 1]?.date ?? "";

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {latestDate ? (
        <MarketSentimentBar
          date={latestDate}
          stat={monthData.marketStatsByDay[latestDate]}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <MonthCalendarPicker
            value={selectedMonth}
            options={monthOptions}
            disabled={loadingMonth}
            onChange={(nextMonth) => void handleMonthChange(nextMonth)}
          />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索板块..."
            className="w-44 rounded-md border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
          />
          <span className="text-xs text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {latestDate || "-"}
          </span>
          {loadingMonth ? (
            <span className="text-xs text-inkDim">加载中…</span>
          ) : null}
          {error ? (
            <span className="text-xs text-red-500">{error}</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-inkDim">
            板块发现只读观察；点击「去跟踪」自动建立股票池并同步行情
          </span>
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
        </div>
      </div>

      {notice ? (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs leading-4 text-emerald-700 shadow-lg dark:text-emerald-300"
        >
          {notice}
        </div>
      ) : null}

      {visibleDays.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">该月份暂无盘后数据</p>
          <p className="mt-2 text-[13px] text-inkDim">
            可切换其他月份查看，或等待定时任务（/api/cron/daily）完成抓取与入库
          </p>
        </div>
      ) : gridData.rows.length === 0 ? (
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
                当前月份没有成组板块
              </p>
              <p className="mt-2 text-[13px] text-inkDim">
                可切换其他月份查看更早的板块。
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
          systemCoolingBoardKeys={systemCoolingBoardKeys}
          showPower={showPower}
          stockPricesByDay={monthData.stockPricesByDay}
          trackedSourceBoardKeys={mergedTrackedSourceKeys}
          onTrackBoard={handleTrackBoard}
          onOpenTrackedBoard={handleOpenTrackedBoard}
          keyboardEnabled
          viewMode={viewMode}
          onViewModeChange={setGridViewMode}
        />
      )}
    </div>
  );
}
