"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { BoardMergeDialog, type MergeCandidate } from "@/components/BoardMergeDialog";
import { SentimentCycleBar } from "@/components/SentimentCycleBar";
import { TrackedBoardStocksDialog } from "@/components/TrackedBoardStocksDialog";
import {
  CUSTOM_BOARDS_STORAGE_KEY,
  MERGE_STORAGE_KEY,
  applyBoardMerges,
  applyCustomBoards,
  buildCustomBoardStockUnion,
  createMergeGroupKey,
  customBoardKey,
  mergeBoardKey,
  mergeCustomBoardStocks,
  normalizeMergeGroups,
  remapRecognition,
  type BoardMergeGroup,
  type CustomBoardStockRecord,
  type UserCustomBoard,
} from "@/lib/board-merge";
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
  TIME_RANGE_PRESETS,
  type TimeRangePresetId,
} from "@/lib/date-range";
import {
  DEFAULT_GRID_VIEW_MODE,
  loadGridViewMode,
  setGridViewMode,
  subscribeGridViewMode,
  type GridViewMode,
} from "@/lib/grid-view";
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
  initialBoardOrder: string[];
  userId: string | null;
  focusBoardId?: string;
  /** 去板块发现：由 Tabs 容器切到发现 tab */
  onViewDiscover?: () => void;
};

type FilterMode = "all" | "recognition";

const FILTER_OPTIONS: { id: FilterMode; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "recognition", label: "辨识度" },
];

/** 右侧日期列的显示区间（只影响列跨度，不筛选左侧板块） */
const RANGE_OPTIONS: { id: TimeRangePresetId; label: string; title: string }[] = [
  { id: "2w", label: "2周", title: "最近 2 周（约 10 个交易日）" },
  { id: "1m", label: "1个月", title: "最近 1 个月（约 22 个交易日）" },
  { id: "2m", label: "2个月", title: "最近 2 个月（约 44 个交易日）" },
  { id: "3m", label: "3个月", title: "最近 3 个月（约 66 个交易日）" },
  { id: "all", label: "全部", title: "全部可用日期" },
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

/** RPC 调用失败时刷新会话并重试一次，降低令牌过期/瞬时网络抖动导致的失败 */
async function rpcWithRetry(
  supabase: ReturnType<typeof createClient>,
  fn: string,
  args: Record<string, unknown>
): Promise<{ error: { message?: string } | null }> {
  let lastError: { message?: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await supabase.rpc(fn, args);
    if (!error) return { error: null };
    lastError = error;
    if (attempt === 0) {
      const message = error.message ?? "";
      if (/jwt|token|unauthorized|expired/i.test(message)) {
        try {
          await supabase.auth.refreshSession();
        } catch {
          // 刷新失败仍继续重试一次
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  return { error: lastError };
}

export function TrackedBoardsWorkbench({
  initialBoards,
  initialStocks,
  stockPricesByDay,
  baseBoardStocks,
  initialMarks,
  initialStages,
  initialStockOrder,
  initialBoardOrder,
  userId,
  focusBoardId,
  onViewDiscover,
}: Props) {
  const canPersist = Boolean(userId && isSupabaseConfigured());
  const [boards, setBoards] = useState<TrackedBoard[]>(initialBoards);
  const [stocks, setStocks] = useState<TrackedBoardStock[]>(initialStocks);
  const [localHydrated, setLocalHydrated] = useState(false);
  const [rangeId, setRangeId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [viewMode, setViewMode] = useState<GridViewMode>(DEFAULT_GRID_VIEW_MODE);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [showPower, setShowPower] = useState(false);
  const [manageBoardId, setManageBoardId] = useState<string | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merges, setMerges] = useState<BoardMergeGroup[]>([]);
  const [customBoards, setCustomBoards] = useState<UserCustomBoard[]>([]);
  /** 自定义板块的手动股票（成员股票由当前跟踪股票池实时求并集） */
  const [customBoardStocks, setCustomBoardStocks] = useState<
    CustomBoardStockRecord[]
  >([]);
  const [mergeHydrated, setMergeHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const mergeRaw = window.localStorage.getItem(MERGE_STORAGE_KEY);
      if (mergeRaw) {
        setMerges(
          normalizeMergeGroups(JSON.parse(mergeRaw)).filter((item) => !item.permanent)
        );
      }
      const customRaw = window.localStorage.getItem(CUSTOM_BOARDS_STORAGE_KEY);
      if (customRaw) {
        const parsed = JSON.parse(customRaw) as {
          boards?: UserCustomBoard[];
          stocks?: CustomBoardStockRecord[];
        };
        if (Array.isArray(parsed.boards)) {
          setCustomBoards(
            parsed.boards
              .filter(
                (board) =>
                  board &&
                  typeof board.id === "string" &&
                  typeof board.boardKey === "string" &&
                  Array.isArray(board.memberBoardKeys) &&
                  board.memberBoardKeys.length >= 2
              )
              .map((board) => ({
                id: board.id,
                boardKey: board.boardKey,
                name: typeof board.name === "string" ? board.name : "",
                memberBoardKeys: [...new Set(board.memberBoardKeys)],
                createdAt: board.createdAt ?? new Date().toISOString(),
                updatedAt: board.updatedAt ?? new Date().toISOString(),
              }))
          );
        }
        if (Array.isArray(parsed.stocks)) {
          setCustomBoardStocks(
            parsed.stocks
              .filter(
                (stock) =>
                  stock &&
                  typeof stock.boardKey === "string" &&
                  typeof stock.thscode === "string" &&
                  stock.source === "manual"
              )
              .map((stock) => ({
                ...stock,
                ticker: stock.ticker ?? "",
                joinedDate: stock.joinedDate ?? "",
                source: "manual" as const,
              }))
          );
        }
      }
    } catch {
      // 本地合并配置损坏时忽略
    }
    setMergeHydrated(true);
  }, []);

  useEffect(() => {
    if (!mergeHydrated) return;
    try {
      window.localStorage.setItem(MERGE_STORAGE_KEY, JSON.stringify(merges));
      window.localStorage.setItem(
        CUSTOM_BOARDS_STORAGE_KEY,
        JSON.stringify({ boards: customBoards, stocks: customBoardStocks })
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [merges, customBoards, customBoardStocks, mergeHydrated]);

  // 网格视图模式：读取本地偏好并订阅变化，与板块发现页同步
  useEffect(() => {
    setViewMode(loadGridViewMode());
    return subscribeGridViewMode(setViewMode);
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

  /** 临时合并 = 替换成员跟踪板块；自定义板块（永久合并）= 独立附加板块并保留成员 */
  const merged = useMemo(
    () =>
      applyBoardMerges({
        registry: view.registry,
        boardStocks: view.boardStocks,
        merges,
      }),
    [view.registry, view.boardStocks, merges]
  );

  const resolvedCustomBoardStocks = useMemo(() => {
    const list: CustomBoardStockRecord[] = [];
    for (const board of customBoards) {
      const memberStocks = buildCustomBoardStockUnion({
        baseBoardStocks: view.boardStocks,
        memberBoardKeys: board.memberBoardKeys,
        targetBoardKey: board.boardKey,
      });
      const manualStocks = customBoardStocks
        .filter((stock) => stock.boardKey === board.boardKey)
        .map((stock) => ({
          thscode: stock.thscode,
          name: stock.name,
          ticker: stock.ticker,
          joinedDate: stock.joinedDate,
        }));
      list.push(
        ...mergeCustomBoardStocks({
          memberStocks,
          manualStocks,
          targetBoardKey: board.boardKey,
        })
      );
    }
    return list;
  }, [customBoards, customBoardStocks, view.boardStocks]);

  const custom = useMemo(
    () =>
      applyCustomBoards({
        baseRegistry: view.registry,
        registry: merged.registry,
        boardStocks: merged.boardStocks,
        customBoards,
        customBoardStocks: resolvedCustomBoardStocks,
      }),
    [view.registry, merged.registry, merged.boardStocks, customBoards, resolvedCustomBoardStocks]
  );

  const displayGroups = useMemo(
    () => [...merged.merges, ...Object.values(custom.customByBoardKey)],
    [merged.merges, custom.customByBoardKey]
  );
  const hasMerge = merged.merges.length > 0 || custom.customBoardKeys.length > 0;
  const viewRegistry = hasMerge ? custom.registry : view.registry;
  const viewStocks = hasMerge ? custom.boardStocks : view.boardStocks;
  // 成员板块上的辨识度标记映射到合并后的行：临时合并替换成员；自定义板块（永久合并）与成员共存，两边都显示
  const viewMarks = useMemo(() => {
    const aliasByBoardKey = { ...merged.aliasByBoardKey };
    for (const board of customBoards) {
      for (const key of board.memberBoardKeys) {
        if (!(key in aliasByBoardKey)) aliasByBoardKey[key] = board.boardKey;
      }
    }
    return Object.keys(aliasByBoardKey).length > 0
      ? remapRecognition(initialMarks, aliasByBoardKey)
      : initialMarks;
  }, [merged.aliasByBoardKey, customBoards, initialMarks]);

  /** 合并板块的行（`${boardKey}|${thscode}`）-> 包含该股票的成员跟踪板块 id：合并板块里右键标记时写回成员 */
  const markTargetsByRow = useMemo(() => {
    const targets: Record<string, string[]> = {};
    const add = (viewKey: string, boardId: string, thscode: string) => {
      const rowId = `${viewKey}|${thscode}`;
      const list = targets[rowId] ?? (targets[rowId] = []);
      if (!list.includes(boardId)) list.push(boardId);
    };
    for (const stock of stocks) {
      if (stock.status !== "active") continue;
      const { trackedBoardId, thscode } = stock;
      const mergeKey = merged.aliasByBoardKey[trackedBoardId];
      if (mergeKey) add(mergeKey, trackedBoardId, thscode);
      for (const board of customBoards) {
        if (board.memberBoardKeys.includes(trackedBoardId)) {
          add(board.boardKey, trackedBoardId, thscode);
        }
      }
    }
    return targets;
  }, [stocks, merged.aliasByBoardKey, customBoards]);

  // 全景（极窄色块列）模式展示全部已加载日期与全部跟踪板块，不受「显示最近 N」限制
  const effectiveRangeId: TimeRangePresetId =
    viewMode === "overview" ? "all" : rangeId;

  // 「显示最近 N」按成组日筛选板块：取最近 N 个交易日窗口的起始日，成组日早于它的板块不展示
  const rangeStartDate = useMemo(() => {
    const preset = TIME_RANGE_PRESETS.find((item) => item.id === effectiveRangeId);
    if (!preset?.tradingDayCount) return null;
    const dates = Object.keys(stockPricesByDay)
      .filter((date) => Object.keys(stockPricesByDay[date] ?? {}).length > 0)
      .sort();
    if (dates.length <= preset.tradingDayCount) return null;
    return dates[dates.length - preset.tradingDayCount];
  }, [stockPricesByDay, effectiveRangeId]);

  const rangeRegistry = useMemo(() => {
    if (!rangeStartDate) return viewRegistry;
    const filtered: typeof viewRegistry = {};
    for (const [key, record] of Object.entries(viewRegistry)) {
      const groupedDate = record.groupedDates[0] ?? record.startDate;
      if (groupedDate >= rangeStartDate) filtered[key] = record;
    }
    return filtered;
  }, [viewRegistry, rangeStartDate]);

  const rangeStocks = useMemo(
    () =>
      rangeStartDate
        ? viewStocks.filter((stock) => stock.boardKey in rangeRegistry)
        : viewStocks,
    [viewStocks, rangeRegistry, rangeStartDate]
  );

  const snapshot = useMemo(
    () =>
      buildSnapshotFromBoardData({
        registry: rangeRegistry,
        boardStocks: rangeStocks,
        stockPricesByDay,
        // 全景模式取消 66 个交易日截断，用全部已加载行情构建快照（不新增服务端查询）
        windowSize:
          viewMode === "overview" ? Number.MAX_SAFE_INTEGER : undefined,
      }),
    [rangeRegistry, rangeStocks, stockPricesByDay, viewMode]
  );

  const visibleDays = useMemo(
    () => filterTradingDays(snapshot.days, effectiveRangeId),
    [snapshot.days, effectiveRangeId]
  );

  const lifecycles = useMemo<ThemeLifecycle[]>(
    () =>
      Object.values(rangeRegistry)
        .map((record) => ({
          reason: record.boardKey,
          status: (record.endDate ? "ended" : "active") as "active" | "ended",
          startDate: record.startDate,
          endDate: record.endDate ?? undefined,
        }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [rangeRegistry]
  );

  const fullGrid = useMemo(
    () =>
      buildEchelonGrid({
        days: snapshot.days,
        limitUpByDay: snapshot.limitUpByDay,
        limitDownByDay: snapshot.limitDownByDay,
        extraQuotesByDay: snapshot.extraQuotesByDay,
        boardStocks: rangeStocks,
        boardRegistry: rangeRegistry,
        stockPricesByDay,
      }),
    [snapshot, rangeStocks, rangeRegistry, stockPricesByDay]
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

  // 左侧展示时间窗口内成组的跟踪板块：被临时合并吞掉的成员不再单独展示，空板块也要渲染板块头
  const visibleEmptyBoardKeys = useMemo(
    () =>
      view.emptyBoardKeys.filter(
        (key) => !merged.aliasByBoardKey[key] && key in rangeRegistry
      ),
    [view.emptyBoardKeys, merged.aliasByBoardKey, rangeRegistry]
  );

  const trackedBoardInfo = useMemo(() => {
    const base = buildTrackedBoardRowInfos(boards, stocks);
    const info = { ...base };
    for (const group of merged.merges) {
      const key = mergeBoardKey(group.groupKey);
      const record = viewRegistry[key];
      if (!record) continue;
      info[key] = {
        sourceBoardKey: group.groupKey,
        sourceName: record.name,
        sourceStartDate: record.startDate,
        sourceGroupedDate: record.groupedDates[0] ?? record.startDate,
        sourceEndDate: record.endDate,
        status: "active",
        endedAt: null,
        endReason: null,
        pinnedAt: null,
        createdAt: record.createdAt,
        autoCount: viewStocks.filter((stock) => stock.boardKey === key).length,
        manualCount: 0,
        removedCount: 0,
      };
    }
    for (const board of customBoards) {
      const record = viewRegistry[board.boardKey];
      if (!record) continue;
      info[board.boardKey] = {
        sourceBoardKey: board.boardKey,
        sourceName: record.name,
        sourceStartDate: record.startDate,
        sourceGroupedDate: record.groupedDates[0] ?? record.startDate,
        sourceEndDate: record.endDate,
        status: "active",
        endedAt: null,
        endReason: null,
        pinnedAt: null,
        createdAt: record.createdAt,
        autoCount: viewStocks.filter((stock) => stock.boardKey === board.boardKey).length,
        manualCount: resolvedCustomBoardStocks.filter(
          (stock) => stock.boardKey === board.boardKey && stock.source === "manual"
        ).length,
        removedCount: 0,
      };
    }
    return info;
  }, [boards, stocks, merged.merges, customBoards, viewRegistry, viewStocks, resolvedCustomBoardStocks]);

  const manualStockKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const stock of stocks) {
      if (stock.status !== "active" || stock.source !== "manual") continue;
      keys.add(`${stock.trackedBoardId}|${stock.thscode}`);
      const alias = merged.aliasByBoardKey[stock.trackedBoardId];
      if (alias) keys.add(`${alias}|${stock.thscode}`);
    }
    return [...keys];
  }, [stocks, merged.aliasByBoardKey]);

  const groupKeyByBoard = useMemo(() => {
    const map = new Map<string, string>();
    for (const merge of merges) {
      if (merge.permanent) continue;
      for (const key of merge.boardKeys) map.set(key, merge.groupKey);
    }
    return map;
  }, [merges]);

  const mergeCandidates = useMemo<MergeCandidate[]>(() => {
    const groupedOf = (board: TrackedBoard) =>
      board.sourceGroupedDate || board.sourceStartDate;
    return [...boards]
      .sort((a, b) => {
        const groupedA = groupedOf(a);
        const groupedB = groupedOf(b);
        return groupedA === groupedB
          ? a.name.localeCompare(b.name, "zh-Hans-CN")
          : groupedB.localeCompare(groupedA);
      })
      .map((board) => ({
        boardKey: board.id,
        name: board.name,
        startDate: board.sourceStartDate,
        label: board.name,
        latestCount: view.activeStocksByBoard[board.id]?.length ?? 0,
        groupKey: groupKeyByBoard.get(board.id),
      }));
  }, [boards, groupKeyByBoard, view.activeStocksByBoard]);

  const mergeBoardLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const board of boards) map[board.id] = board.name;
    return map;
  }, [boards]);

  const displayFavorites = useMemo(() => {
    const pinned = boards.filter((board) => Boolean(board.pinnedAt)).map((board) => board.id);
    const pinnedSet = new Set(pinned);
    const extra = merged.merges
      .filter((group) => group.boardKeys.some((key) => pinnedSet.has(key)))
      .map((group) => mergeBoardKey(group.groupKey));
    return [...pinned, ...extra];
  }, [boards, merged.merges]);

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
    () => pickDefaultMainline(rangeRegistry, latestSnapshotDate),
    [rangeRegistry, latestSnapshotDate]
  );
  const mainline = useMemo(
    () => resolveMainline(rangeRegistry, manualMainline, latestSnapshotDate),
    [rangeRegistry, manualMainline, latestSnapshotDate]
  );
  const mainlineSeries = useMemo(
    () =>
      buildSentimentCycle({
        days: snapshot.days.map((day) => day.date),
        boardKey: mainline.boardKey,
        registry: rangeRegistry,
        limitUpByDay: snapshot.limitUpByDay,
      }),
    [snapshot.days, snapshot.limitUpByDay, mainline.boardKey, rangeRegistry]
  );
  const mainlineLabel = mainline.boardKey
    ? boardLabels[mainline.boardKey] ??
      rangeRegistry[mainline.boardKey]?.name ??
      mainline.boardKey
    : "无（空窗期）";
  const defaultMainlineLabel = defaultMainlineKey
    ? boardLabels[defaultMainlineKey] ??
      rangeRegistry[defaultMainlineKey]?.name ??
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
        const { error: rpcError } = await rpcWithRetry(supabase, "set_mainline_tracked_board", {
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
                endReason: "manual",
                isMainline: false,
                updatedAt: now,
              }
            : item
        )
      );
      if (!canPersist) return;
      try {
        const supabase = createClient();
        const { error: rpcError } = await rpcWithRetry(supabase, "end_tracked_board", {
          p_board_id: boardKey,
        });
        if (rpcError) throw rpcError;
      } catch (err) {
        const detail = err instanceof Error ? err.message : "";
        console.warn("[tracked] 结束跟踪失败：", detail || err);
        setBoards(prev);
        setError(detail ? `结束跟踪失败：${detail}` : "结束跟踪失败，请稍后重试");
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
            ? {
                ...item,
                status: "active",
                endedAt: null,
                endReason: null,
                updatedAt: now,
              }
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
        const { error: rpcError } = await rpcWithRetry(supabase, "restore_tracked_board", {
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
    [boards, stocks, baseBoardStocks, canPersist]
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
        const { error: rpcError } = await rpcWithRetry(supabase, "pin_tracked_board", {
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
        const { error: rpcError } = await rpcWithRetry(supabase, "rename_tracked_board", {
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
        const { error: rpcError } = await rpcWithRetry(supabase, "add_tracked_board_stock", {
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
      return null;
    },
    [boards, stocks, canPersist]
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
        const { error: rpcError } = await rpcWithRetry(supabase, "remove_tracked_board_stock", {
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
        const { error: rpcError } = await rpcWithRetry(supabase, "restore_tracked_board_stock", {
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
      return null;
    },
    [stocks, canPersist]
  );

  const deleteMerge = useCallback((groupKey: string) => {
    setMerges((prev) => prev.filter((item) => item.groupKey !== groupKey));
  }, []);

  const saveMerge = useCallback(
    (input: { name: string; boardKeys: string[]; replaceGroupKey?: string }) => {
      const boardKeys = [...new Set(input.boardKeys)];
      if (boardKeys.length < 2) {
        if (input.replaceGroupKey) deleteMerge(input.replaceGroupKey);
        return;
      }
      const groupKey = createMergeGroupKey(boardKeys);
      const earliest = Object.values(view.registry)
        .filter((record) => boardKeys.includes(record.boardKey))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const group: BoardMergeGroup = {
        groupKey,
        name: input.name.trim() || earliest?.name || boardKeys[0],
        boardKeys,
      };
      setMerges((prev) => [
        ...prev.filter(
          (item) =>
            item.groupKey !== groupKey && item.groupKey !== input.replaceGroupKey
        ),
        group,
      ]);
    },
    [view.registry, deleteMerge]
  );

  /** 永久合并：临时合并组升级为独立自定义板块（保留成员原跟踪板块） */
  const makePermanent = useCallback(
    (groupKey: string) => {
      const group = merges.find((item) => item.groupKey === groupKey);
      if (!group) return;
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const boardKey = customBoardKey(id);
      const now = new Date().toISOString();
      const memberBoardKeys = [...new Set(group.boardKeys)];
      const earliest = Object.values(view.registry)
        .filter((record) => memberBoardKeys.includes(record.boardKey))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const board: UserCustomBoard = {
        id,
        boardKey,
        name: group.name.trim() || earliest?.name || memberBoardKeys[0],
        memberBoardKeys,
        createdAt: now,
        updatedAt: now,
      };
      setMerges((prev) => prev.filter((item) => item.groupKey !== groupKey));
      setCustomBoards((prev) =>
        prev.some((item) => item.boardKey === boardKey) ? prev : [...prev, board]
      );
    },
    [merges, view.registry]
  );

  const updateCustomBoard = useCallback(
    (input: {
      id: string;
      name: string;
      memberBoardKeys: string[];
      manualStocks: { thscode: string; name: string; ticker: string; joinedDate: string }[];
    }) => {
      const target = customBoards.find((item) => item.id === input.id);
      if (!target) return;
      const memberBoardKeys = [...new Set(input.memberBoardKeys)];
      if (memberBoardKeys.length < 2) return;
      const earliest = Object.values(view.registry)
        .filter((record) => memberBoardKeys.includes(record.boardKey))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const name = input.name.trim() || earliest?.name || target.name;
      const now = new Date().toISOString();
      const manualRecords: CustomBoardStockRecord[] = input.manualStocks.map(
        (stock) => ({
          boardKey: target.boardKey,
          thscode: stock.thscode,
          name: stock.name,
          ticker: stock.ticker,
          joinedDate: stock.joinedDate,
          source: "manual",
        })
      );
      setCustomBoards((prev) =>
        prev.map((item) =>
          item.id === input.id
            ? { ...item, name, memberBoardKeys, updatedAt: now }
            : item
        )
      );
      setCustomBoardStocks((prev) => [
        ...prev.filter((stock) => stock.boardKey !== target.boardKey),
        ...manualRecords,
      ]);
    },
    [customBoards, view.registry]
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
          <div className="flex items-center gap-1.5 text-xs text-inkDim">
            <span>显示最近</span>
            <select
              value={rangeId}
              onChange={(event) =>
                setRangeId(event.target.value as TimeRangePresetId)
              }
              disabled={viewMode === "overview"}
              title={
                viewMode === "overview"
                  ? "全景模式展示全部可用日期"
                  : undefined
              }
              aria-label="显示最近跟踪的板块时间范围"
              className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs leading-4 text-ink outline-none focus:border-accent/60 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {RANGE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id} title={option.title}>
                  {option.label}
                </option>
              ))}
            </select>
            <span>跟踪的板块</span>
          </div>
          <button
            type="button"
            onClick={() => setMergeOpen(true)}
            aria-haspopup="dialog"
            title="按自己的理解把多个跟踪板块合成一个：临时合并只影响本人视图，永久合并为独立自定义板块"
            className="rounded-md border border-line px-2 py-1 text-xs leading-4 text-inkMuted transition-colors hover:text-ink"
          >
            合并板块
            {merged.merges.length > 0 ? `（${merged.merges.length}）` : ""}
          </button>
          {error ? <span className="text-xs text-red-500">{error}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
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

      {boards.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">还没有跟踪板块</p>
          <p className="mt-2 text-[13px] text-inkDim">
            去板块发现点一次「跟踪」，股票池和行情会自动建立。
          </p>
          <a
            href="/workbench/discover"
            onClick={(event) => {
              event.preventDefault();
              onViewDiscover?.();
            }}
            className="mt-4 inline-block rounded-md border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs text-accent hover:bg-accent/15"
          >
            去板块发现
          </a>
        </div>
      ) : !hasGridContent ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">当前区间无跟踪板块数据</p>
          <p className="mt-2 text-[13px] text-inkDim">
            可调整「显示」区间查看更早的跟踪板块。
          </p>
        </div>
      ) : (
        <EchelonGrid
          key={
            [
              ...merges.map((item) => item.groupKey),
              ...customBoards.map(
                (item) =>
                  `${item.id}:${item.name}:${item.memberBoardKeys.join(",")}`
              ),
            ]
              .sort()
              .join(";") || "none"
          }
          mode="tracked"
          personalEnabled
          data={gridData}
          themeLifecycles={lifecycles}
          boardMeta={snapshot.boardMeta}
          filter={filter}
          showPower={showPower}
          initialMarks={viewMarks}
          marksUserId={userId}
          initialFavorites={displayFavorites}
          initialStockOrder={initialStockOrder}
          initialBoardOrder={initialBoardOrder}
          initialStages={initialStages}
          merges={displayGroups}
          markTargetsByRow={markTargetsByRow}
          stockPricesByDay={stockPricesByDay}
          keyboardEnabled={!manageBoard && !mergeOpen}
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
          viewMode={viewMode}
          onViewModeChange={setGridViewMode}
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

      {mergeOpen ? (
        <BoardMergeDialog
          merges={merges}
          customBoards={customBoards}
          customBoardStocks={resolvedCustomBoardStocks}
          stockOptions={stockOptions}
          latestTradeDate={latestDate}
          candidates={mergeCandidates}
          boardLabels={mergeBoardLabels}
          onClose={() => setMergeOpen(false)}
          onSubmit={saveMerge}
          onDelete={deleteMerge}
          onMakePermanent={makePermanent}
          onUpdateCustomBoard={updateCustomBoard}
        />
      ) : null}
    </div>
  );
}
