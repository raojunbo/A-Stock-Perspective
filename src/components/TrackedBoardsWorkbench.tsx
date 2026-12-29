"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { EchelonGrid } from "@/components/EchelonGrid";
import { SentimentCycleBar } from "@/components/SentimentCycleBar";
import { TrackedBoardStocksDialog } from "@/components/TrackedBoardStocksDialog";
import { buildEchelonGrid } from "@/lib/echelon";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import {
  buildSentimentCycle,
  pickDefaultMainline,
  resolveMainline,
} from "@/lib/sentiment-cycle";
import {
  DEFAULT_TIME_RANGE_ID,
  filterTradingDays,
  loadTimeRangePreset,
  subscribeTimeRangePreset,
  type TimeRangePresetId,
} from "@/lib/date-range";
import {
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
} from "@/lib/theme-lifecycle";
import {
  buildStockOptions,
  buildTrackedBoardRowInfos,
  buildTrackedBoardView,
  loadLocalTrackedState,
  saveLocalTrackedState,
  sortTrackedBoards,
} from "@/lib/tracked-boards";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import type {
  BoardStockRecord,
  Recognition,
  StockDailyPrice,
  ThemeStageLabel,
  TrackedBoard,
  TrackedBoardStock,
} from "@/lib/types";

type Props = {
  initialBoards: TrackedBoard[];
  initialStocks: TrackedBoardStock[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  /** 全局系统板块股票池：弹窗搜索可选股票 + 本地降级恢复时补复制 */
  baseBoardStocks: BoardStockRecord[];
  initialMarks: Record<string, Recognition>;
  initialStages: Record<string, Record<string, ThemeStageLabel>>;
  initialStockOrder: Record<string, string[]>;
  userId: string | null;
  focusBoardId?: string;
};

type FilterMode = "all" | "recognition";

const FILTER_OPTIONS: { id: FilterMode; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "recognition", label: "辨识度" },
];

type TrackedStockRow = {
  tracked_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
  source: string;
  status: string;
  removed_at: string | null;
  history_start_date: string | null;
  history_backfilled_at: string | null;
};

function rowToTrackedStock(row: TrackedStockRow): TrackedBoardStock {
  return {
    trackedBoardId: row.tracked_board_id,
    thscode: row.thscode,
    name: row.name,
    ticker: row.ticker ?? row.thscode.split(".")[0],
    joinedDate: row.joined_date,
    source: row.source === "manual" ? "manual" : "auto",
    status: row.status === "removed" ? "removed" : "active",
    removedAt: row.removed_at,
    historyStartDate: row.history_start_date,
    historyBackfilledAt: row.history_backfilled_at,
  };
}

export function TrackedBoardsWorkbench({
  initialBoards,
  initialStocks,
  stockPricesByDay,
  baseBoardStocks,
  initialMarks,
  initialStages,
  initialStockOrder,
  userId,
  focusBoardId,
}: Props) {
  const router = useRouter();
  const canPersist = Boolean(userId && isSupabaseConfigured());
  const [boards, setBoards] = useState<TrackedBoard[]>(initialBoards);
  const [stocks, setStocks] = useState<TrackedBoardStock[]>(initialStocks);
  const [localHydrated, setLocalHydrated] = useState(false);
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [showPower, setShowPower] = useState(false);
  const [manageBoardId, setManageBoardId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  useEffect(() => {
    if (canPersist || localHydrated) return;
    const local = loadLocalTrackedState();
    setBoards(local.boards);
    setStocks(local.stocks);
    setLocalHydrated(true);
  }, [canPersist, localHydrated]);

  useEffect(() => {
    if (canPersist || !localHydrated) return;
    saveLocalTrackedState({ boards, stocks });
  }, [boards, stocks, canPersist, localHydrated]);

  const view = useMemo(
    () => buildTrackedBoardView({ trackedBoards: boards, trackedStocks: stocks }),
    [boards, stocks]
  );

  const snapshot = useMemo(
    () =>
      buildSnapshotFromBoardData({
        registry: view.registry,
        boardStocks: view.boardStocks,
        stockPricesByDay,
      }),
    [view.registry, view.boardStocks, stockPricesByDay]
  );

  const visibleDays = useMemo(
    () => filterTradingDays(snapshot.days, presetId),
    [snapshot.days, presetId]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(
    () =>
      Object.values(view.registry)
        .map((record) => ({
          reason: record.boardKey,
          status: (record.endDate ? "ended" : "active") as "active" | "ended",
          startDate: record.startDate,
          endDate: record.endDate ?? undefined,
        }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [view.registry]
  );

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: snapshot.days,
        limitUpByDay: snapshot.limitUpByDay,
        limitDownByDay: snapshot.limitDownByDay,
        extraQuotesByDay: snapshot.extraQuotesByDay,
        boardStocks: view.boardStocks,
        boardRegistry: view.registry,
        stockPricesByDay,
      }),
    [snapshot, view.boardStocks, view.registry, stockPricesByDay]
  );

  const gridData = useMemo(() => {
    const visibleSet = new Set(visibleDays.map((day) => day.date));
    const rows = fullGrid.rows.map((row) => {
      const cells: typeof row.cells = {};
      for (const [date, cell] of Object.entries(row.cells)) {
        if (!visibleSet.has(date)) continue;
        if (!findThemeLifecycleOnDate(lifecycles, row.themeName, date)) continue;
        cells[date] = cell;
      }
      return { ...row, cells };
    });
    return { days: visibleDays, rows };
  }, [fullGrid, visibleDays, lifecycles]);

  // 左侧始终展示全部跟踪板块：空板块（无生效股票）也要渲染板块头
  const visibleEmptyBoardKeys = view.emptyBoardKeys;

  const trackedBoardInfo = useMemo(
    () => buildTrackedBoardRowInfos(boards, stocks),
    [boards, stocks]
  );

  const manualStockKeys = useMemo(
    () =>
      stocks
        .filter((stock) => stock.status === "active" && stock.source === "manual")
        .map((stock) => `${stock.trackedBoardId}|${stock.thscode}`),
    [stocks]
  );

  const stockOptions = useMemo(
    () => buildStockOptions(baseBoardStocks),
    [baseBoardStocks]
  );

  const boardLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const board of boards) {
      map[board.id] = `${board.name}${
        board.status === "ended"
          ? "（已结束跟踪）"
          : board.sourceEndDate
            ? "（原板块已结束）"
            : ""
      }`;
    }
    return map;
  }, [boards]);

  const latestSnapshotDate = snapshot.days[snapshot.days.length - 1]?.date ?? "";
  const manualMainline = boards.find(
    (board) => board.isMainline && board.status === "active"
  )?.id ?? null;
  const defaultMainlineKey = useMemo(
    () => pickDefaultMainline(view.registry, latestSnapshotDate),
    [view.registry, latestSnapshotDate]
  );
  const mainline = useMemo(
    () => resolveMainline(view.registry, manualMainline, latestSnapshotDate),
    [view.registry, manualMainline, latestSnapshotDate]
  );
  const mainlineSeries = useMemo(
    () =>
      buildSentimentCycle({
        days: snapshot.days.map((day) => day.date),
        boardKey: mainline.boardKey,
        registry: view.registry,
        limitUpByDay: snapshot.limitUpByDay,
      }),
    [snapshot.days, snapshot.limitUpByDay, mainline.boardKey, view.registry]
  );
  const mainlineLabel = mainline.boardKey
    ? boardLabels[mainline.boardKey] ??
      view.registry[mainline.boardKey]?.name ??
      mainline.boardKey
    : "无（空窗期）";
  const defaultMainlineLabel = defaultMainlineKey
    ? boardLabels[defaultMainlineKey] ??
      view.registry[defaultMainlineKey]?.name ??
      defaultMainlineKey
    : "无跟踪中板块";
  const mainlineOptions = useMemo(
    () =>
      sortTrackedBoards(boards)
        .filter((board) => board.status === "active")
        .map((board) => ({
          boardKey: board.id,
          label: boardLabels[board.id] ?? board.name,
        })),
    [boards, boardLabels]
  );
  const visibleDates = useMemo(
    () => visibleDays.map((day) => day.date),
    [visibleDays]
  );

  const changeMainline = useCallback(
    async (boardKey: string | null) => {
      const prev = boards;
      setBoards((current) =>
        current.map((board) => ({
          ...board,
          isMainline: boardKey ? board.id === boardKey : false,
        }))
      );
      if (!canPersist) return;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("set_mainline_tracked_board", {
          p_board_id: boardKey,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        console.warn(
          "[tracked] 保存主线指定失败：",
          err instanceof Error ? err.message : err
        );
        setBoards(prev);
        setError("保存主线指定失败");
      }
    },
    [boards, canPersist]
  );

  const endBoard = useCallback(
    async (boardKey: string) => {
      const board = boards.find((item) => item.id === boardKey);
      if (!board || board.status === "ended") return;
      const prev = boards;
      const now = new Date().toISOString();
      setBoards((current) =>
        current.map((item) =>
          item.id === boardKey
            ? {
                ...item,
                status: "ended",
                endedAt: now,
                isMainline: false,
                updatedAt: now,
              }
            : item
        )
      );
      if (!canPersist) return;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("end_tracked_board", {
          p_board_id: boardKey,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        console.warn(
          "[tracked] 结束跟踪失败：",
          err instanceof Error ? err.message : err
        );
        setBoards(prev);
        setError("结束跟踪失败，请稍后重试");
      }
    },
    [boards, canPersist]
  );

  const restoreBoard = useCallback(
    async (boardKey: string) => {
      const board = boards.find((item) => item.id === boardKey);
      if (!board) return;
      const prevBoards = boards;
      const prevStocks = stocks;
      const now = new Date().toISOString();
      setBoards((current) =>
        current.map((item) =>
          item.id === boardKey
            ? { ...item, status: "active", endedAt: null, updatedAt: now }
            : item
        )
      );

      if (!canPersist) {
        // 本地降级：补复制系统当前成员（不重新激活已移除行）
        const existing = new Set(
          prevStocks
            .filter((stock) => stock.trackedBoardId === boardKey)
            .map((stock) => stock.thscode)
        );
        const added: TrackedBoardStock[] = baseBoardStocks
          .filter(
            (stock) =>
              stock.boardKey === board.sourceBoardKey &&
              !existing.has(stock.thscode)
          )
          .map((stock) => ({
            trackedBoardId: boardKey,
            thscode: stock.thscode,
            name: stock.name,
            ticker: stock.ticker,
            joinedDate: stock.joinedDate || board.sourceStartDate,
            source: "auto",
            status: "active",
            removedAt: null,
            historyStartDate: null,
            historyBackfilledAt: null,
          }));
        if (added.length > 0) setStocks((current) => [...current, ...added]);
        return;
      }

      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("restore_tracked_board", {
          p_board_id: boardKey,
        });
        if (rpcError) throw rpcError;
        // 恢复跟踪后补齐停更期间的历史行情缺口
        try {
          await fetch("/api/workbench/tracked/backfill-board", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ trackedBoardId: boardKey }),
          });
        } catch {
          // 回补失败不阻断恢复跟踪
        }
        const { data, error: stockError } = await supabase
          .from("user_tracked_board_stocks")
          .select(
            "tracked_board_id, thscode, name, ticker, joined_date, source, status, removed_at, history_start_date, history_backfilled_at"
          )
          .eq("tracked_board_id", boardKey);
        if (stockError) throw stockError;
        const fetched = ((data ?? []) as TrackedStockRow[]).map(rowToTrackedStock);
        setStocks((current) => [
          ...current.filter((stock) => stock.trackedBoardId !== boardKey),
          ...fetched,
        ]);
        router.refresh();
      } catch (err) {
        console.warn(
          "[tracked] 恢复跟踪失败：",
          err instanceof Error ? err.message : err
        );
        setBoards(prevBoards);
        setStocks(prevStocks);
        setError("恢复跟踪失败，请稍后重试");
      }
    },
    [boards, stocks, baseBoardStocks, canPersist, router]
  );

  const togglePinBoard = useCallback(
    async (boardKey: string, pinned: boolean) => {
      const prev = boards;
      const now = new Date().toISOString();
      setBoards((current) =>
        current.map((item) =>
          item.id === boardKey
            ? { ...item, pinnedAt: pinned ? now : null, updatedAt: now }
            : item
        )
      );
      if (!canPersist) return;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("pin_tracked_board", {
          p_board_id: boardKey,
          p_pinned: pinned,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        console.warn(
          "[tracked] 保存置顶失败：",
          err instanceof Error ? err.message : err
        );
        setBoards(prev);
        setError("保存置顶失败");
      }
    },
    [boards, canPersist]
  );

  const renameBoard = useCallback(
    async (boardKey: string, name: string): Promise<string | null> => {
      const prev = boards;
      const now = new Date().toISOString();
      setBoards((current) =>
        current.map((item) =>
          item.id === boardKey ? { ...item, name, updatedAt: now } : item
        )
      );
      if (!canPersist) return null;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("rename_tracked_board", {
          p_board_id: boardKey,
          p_name: name,
        });
        if (rpcError) throw rpcError;
        return null;
      } catch (err) {
        console.warn(
          "[tracked] 重命名失败：",
          err instanceof Error ? err.message : err
        );
        setBoards(prev);
        return "改名失败，请稍后重试";
      }
    },
    [boards, canPersist]
  );

  const addStock = useCallback(
    async (
      boardKey: string,
      input: { thscode: string; name: string; ticker: string }
    ): Promise<string | null> => {
      const board = boards.find((item) => item.id === boardKey);
      if (!board) return "跟踪板块不存在";
      if (board.status === "ended") return "已结束跟踪的板块不可调整股票";

      const prevStocks = stocks;
      const existing = stocks.find(
        (stock) =>
          stock.trackedBoardId === boardKey && stock.thscode === input.thscode
      );
      if (existing && existing.status === "active") return "股票已在跟踪中";

      const nextRow: TrackedBoardStock = existing
        ? {
            ...existing,
            name: input.name,
            ticker: input.ticker,
            joinedDate: board.sourceStartDate,
            source: "manual",
            status: "active",
            removedAt: null,
            historyStartDate: null,
            historyBackfilledAt: null,
          }
        : {
            trackedBoardId: boardKey,
            thscode: input.thscode,
            name: input.name,
            ticker: input.ticker,
            joinedDate: board.sourceStartDate,
            source: "manual",
            status: "active",
            removedAt: null,
            historyStartDate: null,
            historyBackfilledAt: null,
          };
      setStocks((current) =>
        existing
          ? current.map((stock) =>
              stock.trackedBoardId === boardKey &&
              stock.thscode === input.thscode
                ? nextRow
                : stock
            )
          : [...current, nextRow]
      );

      if (!canPersist) return null;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("add_tracked_board_stock", {
          p_board_id: boardKey,
          p_thscode: input.thscode,
          p_name: input.name,
          p_ticker: input.ticker,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        console.warn(
          "[tracked] 添加股票失败：",
          err instanceof Error ? err.message : err
        );
        setStocks(prevStocks);
        return "添加股票失败，请稍后重试";
      }

      // 回补历史行情（失败不阻断，盘后任务会重试）
      try {
        const response = await fetch("/api/workbench/tracked/backfill", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            trackedBoardId: boardKey,
            thscode: input.thscode,
          }),
        });
        if (response.ok) {
          const json = (await response.json()) as {
            ok?: boolean;
            historyStartDate?: string;
            joinedDate?: string;
            historyBackfilledAt?: string;
          };
          if (json.ok) {
            setStocks((current) =>
              current.map((stock) =>
                stock.trackedBoardId === boardKey &&
                stock.thscode === input.thscode
                  ? {
                      ...stock,
                      historyStartDate:
                        json.historyStartDate ?? stock.historyStartDate,
                      joinedDate: json.joinedDate ?? stock.joinedDate,
                      historyBackfilledAt:
                        json.historyBackfilledAt ?? stock.historyBackfilledAt,
                    }
                  : stock
              )
            );
          }
        }
      } catch (err) {
        console.warn(
          "[tracked] 回补历史行情失败：",
          err instanceof Error ? err.message : err
        );
      }
      router.refresh();
      return null;
    },
    [boards, stocks, canPersist, router]
  );

  const removeStock = useCallback(
    async (boardKey: string, thscode: string): Promise<string | null> => {
      const prevStocks = stocks;
      const now = new Date().toISOString();
      setStocks((current) =>
        current.map((stock) =>
          stock.trackedBoardId === boardKey && stock.thscode === thscode
            ? { ...stock, status: "removed", removedAt: now }
            : stock
        )
      );
      if (!canPersist) return null;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("remove_tracked_board_stock", {
          p_board_id: boardKey,
          p_thscode: thscode,
        });
        if (rpcError) throw rpcError;
        return null;
      } catch (err) {
        console.warn(
          "[tracked] 移除股票失败：",
          err instanceof Error ? err.message : err
        );
        setStocks(prevStocks);
        return "移除股票失败，请稍后重试";
      }
    },
    [stocks, canPersist]
  );

  const restoreStock = useCallback(
    async (boardKey: string, thscode: string): Promise<string | null> => {
      const prevStocks = stocks;
      const target = stocks.find(
        (stock) =>
          stock.trackedBoardId === boardKey && stock.thscode === thscode
      );
      setStocks((current) =>
        current.map((stock) =>
          stock.trackedBoardId === boardKey && stock.thscode === thscode
            ? { ...stock, status: "active", removedAt: null }
            : stock
        )
      );
      if (!canPersist) return null;
      try {
        const supabase = createClient();
        const { error: rpcError } = await supabase.rpc("restore_tracked_board_stock", {
          p_board_id: boardKey,
          p_thscode: thscode,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        console.warn(
          "[tracked] 恢复股票失败：",
          err instanceof Error ? err.message : err
        );
        setStocks(prevStocks);
        return "恢复股票失败，请稍后重试";
      }

      // 恢复股票后补齐移除期间的行情缺口：
      // 手动股票且历史尚未补齐时按手动规则回补；其余按原 joined_date 只补缺失日期
      const manualMode = target?.source === "manual" && !target.historyBackfilledAt;
      try {
        const response = await fetch("/api/workbench/tracked/backfill", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            trackedBoardId: boardKey,
            thscode,
            mode: manualMode ? "manual" : "gap",
          }),
        });
        if (response.ok) {
          const json = (await response.json()) as {
            ok?: boolean;
            historyStartDate?: string;
            joinedDate?: string;
            historyBackfilledAt?: string;
          };
          if (json.ok && manualMode) {
            setStocks((current) =>
              current.map((stock) =>
                stock.trackedBoardId === boardKey && stock.thscode === thscode
                  ? {
                      ...stock,
                      historyStartDate:
                        json.historyStartDate ?? stock.historyStartDate,
                      joinedDate: json.joinedDate ?? stock.joinedDate,
                      historyBackfilledAt:
                        json.historyBackfilledAt ?? stock.historyBackfilledAt,
                    }
                  : stock
              )
            );
          }
        }
      } catch {
        // 失败保留待盘后重试
      }
      router.refresh();
      return null;
    },
    [stocks, canPersist, router]
  );

  const manageBoard = manageBoardId
    ? boards.find((board) => board.id === manageBoardId)
    : undefined;
  const focusKey =
    focusBoardId && boards.some((board) => board.id === focusBoardId)
      ? focusBoardId
      : undefined;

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
  const hasGridContent = gridData.rows.length > 0 || visibleEmptyBoardKeys.length > 0;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {boards.length > 0 ? (
        <SentimentCycleBar
          series={mainlineSeries}
          visibleDates={visibleDates}
          mainlineLabel={mainlineLabel}
          mainlineIsManual={mainline.isManual}
          defaultLabel={defaultMainlineLabel}
          options={mainlineOptions}
          manualKey={mainline.isManual ? mainline.boardKey : null}
          onChangeMainline={(boardKey) => void changeMainline(boardKey)}
        />
      ) : null}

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
          <Link
            href="/workbench/discover"
            className="rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-xs leading-4 text-accent hover:bg-accent/15"
          >
            去板块发现添加跟踪
          </Link>
          <span className="text-xs text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {latestDate}
          </span>
          {error ? <span className="text-xs text-red-500">{error}</span> : null}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-inkDim">筛选</span>
          <div className="flex items-center gap-0.5">
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setFilter(option.id)}
                  aria-pressed={active}
                  className={`rounded px-2 py-0.5 text-xs leading-4 transition-colors ${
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

      {boards.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">还没有跟踪板块</p>
          <p className="mt-2 text-[13px] text-inkDim">
            去板块发现点一次「跟踪」，股票池和行情会自动建立。
          </p>
          <Link
            href="/workbench/discover"
            className="mt-4 inline-block rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs text-accent hover:bg-accent/15"
          >
            去板块发现
          </Link>
        </div>
      ) : !hasGridContent ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">当前时间范围内无跟踪板块数据</p>
          <p className="mt-2 text-[13px] text-inkDim">
            可调整顶部时间范围查看更早的跟踪板块。
          </p>
        </div>
      ) : (
        <EchelonGrid
          mode="tracked"
          personalEnabled
          data={gridData}
          themeLifecycles={lifecycles}
          boardMeta={snapshot.boardMeta}
          filter={filter}
          showPower={showPower}
          initialMarks={initialMarks}
          marksUserId={userId}
          initialFavorites={boards
            .filter((board) => Boolean(board.pinnedAt))
            .map((board) => board.id)}
          initialStockOrder={initialStockOrder}
          initialStages={initialStages}
          stockPricesByDay={stockPricesByDay}
          keyboardEnabled={!manageBoard}
          trackedBoardInfo={trackedBoardInfo}
          emptyBoardKeys={visibleEmptyBoardKeys}
          manualStockKeys={manualStockKeys}
          focusBoardKey={focusKey}
          onManageStocks={(boardKey) => setManageBoardId(boardKey)}
          onEndBoard={(boardKey) => void endBoard(boardKey)}
          onRestoreBoard={(boardKey) => void restoreBoard(boardKey)}
          onTogglePinBoard={(boardKey, pinned) =>
            void togglePinBoard(boardKey, pinned)
          }
        />
      )}

      {manageBoard ? (
        <TrackedBoardStocksDialog
          board={manageBoard}
          activeStocks={view.activeStocksByBoard[manageBoard.id] ?? []}
          removedStocks={view.removedStocksByBoard[manageBoard.id] ?? []}
          stockOptions={stockOptions}
          backfillEnabled={canPersist}
          onClose={() => setManageBoardId(null)}
          onAddStock={(input) => addStock(manageBoard.id, input)}
          onRemoveStock={(thscode) => removeStock(manageBoard.id, thscode)}
          onRestoreStock={(thscode) => restoreStock(manageBoard.id, thscode)}
          onRenameBoard={(name) => renameBoard(manageBoard.id, name)}
        />
      ) : null}
    </div>
  );
}
