"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { BoardMergeDialog, type MergeCandidate } from "@/components/BoardMergeDialog";
import { WatchLauncher } from "@/components/watch/WatchLauncher";
import type { WatchOption } from "@/lib/watch/watch";
import { SentimentCycleBar } from "@/components/SentimentCycleBar";
import { buildEchelonGrid } from "@/lib/echelon";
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
import { formatBoardLabel } from "@/lib/board-label";
import {
  applyBoardMerges,
  applyCustomBoards,
  buildCustomBoardStockUnion,
  buildStockOptions,
  createMergeGroupKey,
  customBoardKey,
  CUSTOM_BOARDS_STORAGE_KEY,
  mergeCustomBoardStocks,
  MERGE_STORAGE_KEY,
  normalizeMergeGroups,
  remapRecognition,
  type BoardMergeGroup,
  type CustomBoardStockRecord,
  type ManualStockInput,
  type UserCustomBoard,
} from "@/lib/board-merge";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
} from "@/lib/theme-lifecycle";
import type {
  ThemeStageLabel,
  BoardRecord,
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
  /** 当前用户的临时板块合并组（登录用户来自库，未登录来自 localStorage） */
  initialMerges?: BoardMergeGroup[];
  /** 当前用户的自定义板块定义（独立数据表；未登录时来自 localStorage） */
  initialCustomBoards?: UserCustomBoard[];
  /** 自定义板块自己的股票池（含 member / manual 来源） */
  initialCustomBoardStocks?: CustomBoardStockRecord[];
  /** 当前用户特别关注的板块 key（登录用户来自库，未登录来自 localStorage） */
  initialFavorites?: string[];
  /** 当前用户手动指定的短线情绪周期主线板块 key；null = 自动认定（未登录时来自 localStorage） */
  initialMainlineBoardKey?: string | null;
  /** 当前用户板块内股票自定义顺序（登录用户来自库，未登录来自 localStorage） */
  initialStockOrder?: Record<string, string[]>;
  /** 当前用户手填的板块周期阶段：boardKey -> 交易日 -> 阶段（登录用户来自库，未登录来自 localStorage） */
  initialStages?: Record<string, Record<string, ThemeStageLabel>>;
};

type FilterMode = "all" | "recognition";

const FILTER_OPTIONS: { id: FilterMode; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "recognition", label: "辨识度" },
];

/** 未登录时手动指定主线板块的本地存储 key */
const MAINLINE_STORAGE_KEY = "astp-mainline-board-v1";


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
  initialCustomBoards,
  initialCustomBoardStocks,
  initialFavorites,
  initialMainlineBoardKey,
  initialStockOrder,
  initialStages,
}: Props) {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [showPower, setShowPower] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merges, setMerges] = useState<BoardMergeGroup[]>(() => initialMerges ?? []);
  const [customBoards, setCustomBoards] = useState<UserCustomBoard[]>(
    () => initialCustomBoards ?? []
  );
  const [customBoardStocks, setCustomBoardStocks] = useState<
    CustomBoardStockRecord[]
  >(() => initialCustomBoardStocks ?? []);
  /** 用户手动指定的短线情绪周期主线板块 key；null = 自动认定（生命周期最长） */
  const [manualMainline, setManualMainline] = useState<string | null>(
    () => initialMainlineBoardKey ?? null
  );
  const mainlineHydratedRef = useRef(false);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  /** 登录用户合并配置落库；未登录（含开发跳过鉴权）落 localStorage */
  const canPersistMerges = Boolean(marksUserId && isSupabaseConfigured());
  const localHydratedRef = useRef(false);

  useEffect(() => {
    if (canPersistMerges || localHydratedRef.current) return;
    localHydratedRef.current = true;
    try {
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
                  typeof stock.thscode === "string"
              )
              .map((stock) => ({
                ...stock,
                ticker: stock.ticker ?? "",
                joinedDate: stock.joinedDate ?? "",
                source: stock.source === "manual" ? "manual" : "member",
              }))
          );
        }
      }

      const raw = window.localStorage.getItem(MERGE_STORAGE_KEY);
      if (raw) {
        const local = normalizeMergeGroups(JSON.parse(raw));
        const temp = local.filter((item) => !item.permanent);
        const legacyPermanent = local.filter((item) => item.permanent);
        if (temp.length > 0) setMerges(temp);
        if (legacyPermanent.length > 0) {
          const now = new Date().toISOString();
          const migratedBoards: UserCustomBoard[] = [];
          const migratedStocks: CustomBoardStockRecord[] = [];
          for (const group of legacyPermanent) {
            const boardKey = customBoardKey(group.groupKey);
            migratedBoards.push({
              id: `legacy-${group.groupKey}`,
              boardKey,
              name: group.name,
              memberBoardKeys: [...new Set(group.boardKeys)],
              createdAt: now,
              updatedAt: now,
            });
            migratedStocks.push(
              ...buildCustomBoardStockUnion({
                baseBoardStocks: boardStocks ?? [],
                memberBoardKeys: group.boardKeys,
                targetBoardKey: boardKey,
              })
            );
          }
          setCustomBoards((prev) => {
            const existing = new Set(prev.map((board) => board.boardKey));
            const add = migratedBoards.filter((board) => !existing.has(board.boardKey));
            return add.length > 0 ? [...prev, ...add] : prev;
          });
          setCustomBoardStocks((prev) => {
            const existing = new Set(prev.map((stock) => stock.boardKey));
            const add = migratedStocks.filter((stock) => !existing.has(stock.boardKey));
            return add.length > 0 ? [...prev, ...add] : prev;
          });
        }
      }
    } catch {
      // 本地合并配置损坏时忽略
    }
  }, [canPersistMerges, boardStocks]);

  useEffect(() => {
    if (canPersistMerges) return;
    try {
      window.localStorage.setItem(MERGE_STORAGE_KEY, JSON.stringify(merges));
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [merges, canPersistMerges]);

  useEffect(() => {
    if (canPersistMerges) return;
    try {
      window.localStorage.setItem(
        CUSTOM_BOARDS_STORAGE_KEY,
        JSON.stringify({ boards: customBoards, stocks: customBoardStocks })
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [customBoards, customBoardStocks, canPersistMerges]);

  /** 手动指定主线：未登录（含开发跳过鉴权）时从/向 localStorage 同步 */
  useEffect(() => {
    if (canPersistMerges) {
      mainlineHydratedRef.current = true;
      return;
    }
    try {
      const raw = window.localStorage.getItem(MAINLINE_STORAGE_KEY);
      if (raw) setManualMainline(raw);
    } catch {
      // 本地主线记录损坏时忽略
    }
    mainlineHydratedRef.current = true;
  }, [canPersistMerges]);

  useEffect(() => {
    if (!mainlineHydratedRef.current || canPersistMerges) return;
    try {
      if (manualMainline) {
        window.localStorage.setItem(MAINLINE_STORAGE_KEY, manualMainline);
      } else {
        window.localStorage.removeItem(MAINLINE_STORAGE_KEY);
      }
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [manualMainline, canPersistMerges]);

  /** 切换手动指定主线（传 null 恢复自动认定）；登录用户落库 user_mainline_board */
  const changeMainline = useCallback(
    (boardKey: string | null) => {
      setManualMainline(boardKey);
      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        if (!boardKey) {
          void supabase
            .from("user_mainline_board")
            .delete()
            .eq("user_id", marksUserId)
            .then(({ error }) => {
              if (error) console.warn("[mainline] 清除主线指定失败：", error.message);
            });
        } else {
          void supabase
            .from("user_mainline_board")
            .upsert(
              {
                user_id: marksUserId,
                board_key: boardKey,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "user_id" }
            )
            .then(({ error }) => {
              if (error) console.warn("[mainline] 保存主线指定失败：", error.message);
            });
        }
      } catch (error) {
        console.warn(
          "[mainline] 主线指定写入异常：",
          error instanceof Error ? error.message : error
        );
      }
    },
    [canPersistMerges, marksUserId]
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

  /** 落库一条合并组（未登录时由 localStorage 副作用负责持久化） */
  const persistMergeSave = useCallback(
    (group: BoardMergeGroup) => {
      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        void supabase
          .from("user_board_merges")
          .upsert(
            {
              user_id: marksUserId,
              group_key: group.groupKey,
              name: group.name,
              board_keys: group.boardKeys,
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
    [canPersistMerges, marksUserId]
  );

  const saveMerge = useCallback(
    (input: { name: string; boardKeys: string[]; replaceGroupKey?: string }) => {
      const boardKeys = [...new Set(input.boardKeys)];
      // 成员不足 2 个：编辑时把子板块点光了，等同解除该组
      if (boardKeys.length < 2) {
        if (input.replaceGroupKey) deleteMerge(input.replaceGroupKey);
        return;
      }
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
        ...prev.filter(
          (item) =>
            item.groupKey !== groupKey && item.groupKey !== input.replaceGroupKey
        ),
        group,
      ]);
      if (input.replaceGroupKey && input.replaceGroupKey !== groupKey) {
        deleteMerge(input.replaceGroupKey);
      }
      persistMergeSave(group);
    },
    [boardRegistry, deleteMerge, persistMergeSave]
  );

  /** 永久合并：把临时合并组升级为独立的自定义板块（独立数据表，不可解除） */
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
      const earliest = Object.values(boardRegistry ?? {})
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
      const unionStocks = buildCustomBoardStockUnion({
        baseBoardStocks: boardStocks ?? [],
        memberBoardKeys,
        targetBoardKey: boardKey,
      });
      setMerges((prev) => prev.filter((item) => item.groupKey !== groupKey));
      setCustomBoards((prev) =>
        prev.some((item) => item.boardKey === boardKey) ? prev : [...prev, board]
      );
      setCustomBoardStocks((prev) => [
        ...prev.filter((stock) => stock.boardKey !== boardKey),
        ...unionStocks,
      ]);

      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        void supabase
          .rpc("promote_merge_to_custom_board", {
            p_group_key: groupKey,
            p_id: id,
            p_name: board.name,
          })
          .then(({ data, error }) => {
            if (error) {
              console.warn("[merges] 永久合并写入失败：", error.message);
              setCustomBoards((prev) =>
                prev.filter((item) => item.boardKey !== boardKey)
              );
              setCustomBoardStocks((prev) =>
                prev.filter((stock) => stock.boardKey !== boardKey)
              );
              setMerges((prev) =>
                prev.some((item) => item.groupKey === groupKey)
                  ? prev
                  : [...prev, group]
              );
              return;
            }
            const row = (Array.isArray(data) ? data[0] : data) as
              | {
                  id?: string;
                  board_key?: string;
                  name?: string;
                  member_board_keys?: string[] | null;
                  created_at?: string;
                  updated_at?: string;
                }
              | null;
            if (!row) return;
            setCustomBoards((prev) =>
              prev.map((item) =>
                item.boardKey === boardKey
                  ? {
                      ...item,
                      id: row.id ?? item.id,
                      boardKey: row.board_key ?? item.boardKey,
                      name: row.name ?? item.name,
                      memberBoardKeys: Array.isArray(row.member_board_keys)
                        ? [...new Set(row.member_board_keys)]
                        : item.memberBoardKeys,
                      createdAt: row.created_at ?? item.createdAt,
                      updatedAt: row.updated_at ?? item.updatedAt,
                    }
                  : item
              )
            );
          });
      } catch (error) {
        console.warn(
          "[merges] 永久合并异常：",
          error instanceof Error ? error.message : error
        );
      }
    },
    [boardRegistry, boardStocks, canPersistMerges, marksUserId, merges]
  );

  /** 保存自定义板块：名称 + 成员 + 手动股票集合（成员并集自动重建，手动股票独立保留） */
  const updateCustomBoard = useCallback(
    (input: {
      id: string;
      name: string;
      memberBoardKeys: string[];
      manualStocks: ManualStockInput[];
    }) => {
      const target = customBoards.find((item) => item.id === input.id);
      if (!target) return;
      const memberBoardKeys = [...new Set(input.memberBoardKeys)];
      if (memberBoardKeys.length < 2) return;
      const earliest = Object.values(boardRegistry ?? {})
        .filter((record) => memberBoardKeys.includes(record.boardKey))
        .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
      const name = input.name.trim() || earliest?.name || target.name;
      const now = new Date().toISOString();
      const memberStocks = buildCustomBoardStockUnion({
        baseBoardStocks: boardStocks ?? [],
        memberBoardKeys,
        targetBoardKey: target.boardKey,
      });
      const nextStocks = mergeCustomBoardStocks({
        memberStocks,
        manualStocks: input.manualStocks,
        targetBoardKey: target.boardKey,
      });
      const prevStocks = customBoardStocks.filter(
        (stock) => stock.boardKey === target.boardKey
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
        ...nextStocks,
      ]);

      if (!canPersistMerges || !marksUserId) return;
      try {
        const supabase = createClient();
        void supabase
          .rpc("save_custom_board", {
            p_id: input.id,
            p_name: name,
            p_member_board_keys: memberBoardKeys,
            p_manual_stocks: input.manualStocks,
          })
          .then(({ data, error }) => {
            if (error) {
              console.warn("[custom] 保存自定义板块失败：", error.message);
              setCustomBoards((prev) =>
                prev.map((item) => (item.id === input.id ? target : item))
              );
              setCustomBoardStocks((prev) => [
                ...prev.filter((stock) => stock.boardKey !== target.boardKey),
                ...prevStocks,
              ]);
              return;
            }
            const row = (Array.isArray(data) ? data[0] : data) as
              | {
                  name?: string;
                  member_board_keys?: string[] | null;
                  updated_at?: string;
                }
              | null;
            if (!row) return;
            setCustomBoards((prev) =>
              prev.map((item) =>
                item.id === input.id
                  ? {
                      ...item,
                      name: row.name ?? item.name,
                      memberBoardKeys: Array.isArray(row.member_board_keys)
                        ? [...new Set(row.member_board_keys)]
                        : item.memberBoardKeys,
                      updatedAt: row.updated_at ?? item.updatedAt,
                    }
                  : item
              )
            );
          });
      } catch (error) {
        console.warn(
          "[custom] 保存自定义板块异常：",
          error instanceof Error ? error.message : error
        );
      }
    },
    [
      boardRegistry,
      boardStocks,
      canPersistMerges,
      customBoardStocks,
      customBoards,
      marksUserId,
    ]
  );

  /** 临时合并 = 替换成员板块；自定义板块 = 独立数据表附加到视图并保留成员板块 */
  const merged = useMemo(
    () =>
      applyBoardMerges({
        registry: boardRegistry ?? {},
        boardStocks: boardStocks ?? [],
        merges,
      }),
    [boardRegistry, boardStocks, merges]
  );
  const custom = useMemo(
    () =>
      applyCustomBoards({
        baseRegistry: boardRegistry ?? {},
        registry: merged.registry,
        boardStocks: merged.boardStocks,
        customBoards,
        customBoardStocks,
      }),
    [boardRegistry, merged, customBoards, customBoardStocks]
  );
  const displayGroups = useMemo(
    () => [...merges, ...Object.values(custom.customByBoardKey)],
    [merges, custom.customByBoardKey]
  );
  const stockOptions = useMemo(
    () => buildStockOptions(boardStocks ?? []),
    [boardStocks]
  );
  const hasMerge = merged.merges.length > 0 || custom.customBoardKeys.length > 0;

  const viewRegistry = hasMerge ? custom.registry : boardRegistry;
  const viewStocks = hasMerge ? custom.boardStocks : boardStocks;
  const hasTempMerge = merged.merges.length > 0;
  const viewMarks = useMemo(
    () =>
      hasTempMerge
        ? remapRecognition(initialMarks, merged.aliasByBoardKey)
        : initialMarks,
    [hasTempMerge, initialMarks, merged]
  );
  const viewAutoMarks = useMemo(
    () =>
      hasTempMerge ? remapRecognition(autoMarks, merged.aliasByBoardKey) : autoMarks,
    [hasTempMerge, autoMarks, merged]
  );

  const viewSnapshot = useMemo(() => {
    if (!hasMerge) return snapshot;
    const next = buildSnapshotFromBoardData({
      registry: custom.registry,
      boardStocks: custom.boardStocks,
      stockPricesByDay: stockPricesByDay ?? {},
    });
    return next.days.length > 0 ? next : snapshot;
  }, [hasMerge, custom, snapshot, stockPricesByDay]);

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
          trackedThemes.has(row.themeName) && (!activeTheme || row.themeName === activeTheme)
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
  }, [fullGrid, visibleDays, lifecycles, activeTheme]);

  /** 摸鱼盯盘可选标的：当前视图每行的（标的 + 所属板块）组合 */
  const watchOptions = useMemo<WatchOption[]>(() => {
    const latestDate = viewSnapshot.days[viewSnapshot.days.length - 1]?.date ?? "";
    const items = gridData.rows.map((row) => {
      const meta = viewSnapshot.boardMeta?.[row.themeName];
      const price = latestDate
        ? stockPricesByDay?.[latestDate]?.[row.thscode]
        : undefined;
      return {
        thscode: row.thscode,
        stockName: row.displayName,
        ticker: price?.ticker || row.thscode.split(".")[0],
        boardKey: row.themeName,
        boardLabel: formatBoardLabel(meta) || row.themeName,
        boardBrief: meta
          ? {
              tradeDate: latestDate,
              limitUpCount: meta.latestCount,
              maxBoard: meta.latestMaxBoard,
              aliveCount: meta.latestAliveCount,
              sealRate: meta.latestSealRate,
            }
          : null,
        initialPrice: price && price.closePrice > 0 ? price.closePrice : null,
        initialChangePct: price ? price.priceChangeRatioPct : null,
      } satisfies WatchOption;
    });
    return items.sort((a, b) =>
      a.boardLabel === b.boardLabel
        ? a.stockName.localeCompare(b.stockName, "zh-Hans-CN")
        : a.boardLabel.localeCompare(b.boardLabel, "zh-Hans-CN")
    );
  }, [gridData.rows, viewSnapshot.boardMeta, viewSnapshot.days, stockPricesByDay]);

  /** 板块展示名（分词 · 创建日期），合并弹窗与网格标注共用 */
  const boardLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [key, record] of Object.entries(boardRegistry ?? {})) {
      map[key] = formatBoardLabel(record) || record.name;
    }
    return map;
  }, [boardRegistry]);

  /** boardKey -> 所属临时合并组；永久合并的成员仍是独立板块，可继续参与新合并 */
  const groupKeyByBoard = useMemo(() => {
    const map = new Map<string, string>();
    for (const merge of merges) {
      if (merge.permanent) continue;
      for (const key of merge.boardKeys) map.set(key, merge.groupKey);
    }
    return map;
  }, [merges]);

  /** 弹窗里的板块：与左栏同口径，按成组日（进入视野）倒序（越靠近现在越靠前），同一天按名称 */
  const mergeCandidates = useMemo<MergeCandidate[]>(() => {
    const groupedOf = (record: { groupedDates: string[]; startDate: string }) =>
      record.groupedDates[0] ?? record.startDate;
    return Object.values(boardRegistry ?? {})
      .sort((a, b) => {
        const groupedA = groupedOf(a);
        const groupedB = groupedOf(b);
        return groupedA === groupedB
          ? a.name.localeCompare(b.name, "zh-Hans-CN")
          : groupedB.localeCompare(groupedA);
      })
      .map((record) => ({
        boardKey: record.boardKey,
        name: record.name,
        startDate: record.startDate,
        label: boardLabels[record.boardKey] ?? record.boardKey,
        latestCount: snapshot.boardMeta?.[record.boardKey]?.latestCount ?? 0,
        groupKey: groupKeyByBoard.get(record.boardKey),
      }));
  }, [snapshot.boardMeta, boardRegistry, boardLabels, groupKeyByBoard]);

  /** 短线情绪周期：主线板块（手动指定优先，否则默认跟踪中启动日最早 = 生命周期最长） */
  const latestSnapshotDate = snapshot.days[snapshot.days.length - 1]?.date ?? "";
  const defaultMainlineKey = useMemo(
    () => pickDefaultMainline(boardRegistry ?? {}, latestSnapshotDate),
    [boardRegistry, latestSnapshotDate]
  );
  const mainline = useMemo(
    () => resolveMainline(boardRegistry ?? {}, manualMainline, latestSnapshotDate),
    [boardRegistry, manualMainline, latestSnapshotDate]
  );
  const mainlineSeries = useMemo(
    () =>
      buildSentimentCycle({
        days: snapshot.days.map((day) => day.date),
        boardKey: mainline.boardKey,
        registry: boardRegistry ?? {},
        limitUpByDay: snapshot.limitUpByDay,
      }),
    [snapshot.days, snapshot.limitUpByDay, mainline.boardKey, boardRegistry]
  );
  const mainlineLabel = mainline.boardKey
    ? boardLabels[mainline.boardKey] ??
      boardRegistry?.[mainline.boardKey]?.name ??
      mainline.boardKey
    : "无（空窗期）";
  const defaultMainlineLabel = defaultMainlineKey
    ? boardLabels[defaultMainlineKey] ??
      boardRegistry?.[defaultMainlineKey]?.name ??
      defaultMainlineKey
    : "无跟踪中板块";
  const mainlineOptions = useMemo(() => {
    const groupedOf = (record: BoardRecord) =>
      record.groupedDates[0] ?? record.startDate;
    return Object.values(boardRegistry ?? {})
      .sort((a, b) => {
        const groupedA = groupedOf(a);
        const groupedB = groupedOf(b);
        return groupedA === groupedB
          ? a.name.localeCompare(b.name, "zh-Hans-CN")
          : groupedB.localeCompare(groupedA);
      })
      .map((record) => ({
        boardKey: record.boardKey,
        label: `${boardLabels[record.boardKey] ?? record.name}${
          record.endDate ? "（已结束）" : ""
        }`,
      }));
  }, [boardRegistry, boardLabels]);
  const visibleDates = useMemo(
    () => visibleDays.map((day) => day.date),
    [visibleDays]
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <SentimentCycleBar
        series={mainlineSeries}
        visibleDates={visibleDates}
        mainlineLabel={mainlineLabel}
        mainlineIsManual={mainline.isManual}
        defaultLabel={defaultMainlineLabel}
        options={mainlineOptions}
        manualKey={mainline.isManual ? mainline.boardKey : null}
        onChangeMainline={changeMainline}
      />
      {theme ? (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-[13px] sm:flex-row sm:items-center sm:justify-between">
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
          <button
            type="button"
            onClick={() => setMergeOpen(true)}
            aria-haspopup="dialog"
            title="按自己的理解把多个板块合成一个：只影响本人视图，底层板块不变"
            className={`rounded-md border px-2 py-1 text-xs leading-4 transition-colors ${
              hasTempMerge || custom.customBoardKeys.length > 0
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-line text-inkMuted hover:text-ink"
            }`}
          >
            合并板块
            {hasTempMerge ? `（${merged.merges.length}）` : ""}
          </button>
          <WatchLauncher options={watchOptions} />
          <span className="text-xs text-inkDim" title="数据来源：同花顺扶摇">
            同花顺 · {viewSnapshot.days[viewSnapshot.days.length - 1]?.date ?? ""}
          </span>
          {viewSnapshot.boardMeta ? (
            <span
              className="text-xs text-inkDim"
              title="涨停原因板块库：涨停原因拆词聚类至少 4 家成组后入册，按龙头回撤 50% 结束跟踪；同名实例按创建日期区分；成员入池后持续跟踪每日行情"
            >
              涨停原因板块库
            </span>
          ) : null}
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

      {gridData.rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-[15px] text-inkMuted">
            {activeTheme
              ? "当前时间范围内无该板块跟踪数据"
              : viewSnapshot.boardMeta
                ? "当前时间范围内没有板块库跟踪数据"
                : "当前条件下没有符合条件的板块"}
          </p>
          <p className="mt-2 text-[13px] text-inkDim">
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
          data={gridData}
          themeLifecycles={lifecycles}
          boardMeta={viewSnapshot.boardMeta}
          filter={filter}
          showPower={showPower}
          initialMarks={viewMarks}
          autoMarks={viewAutoMarks}
          marksUserId={marksUserId}
          merges={displayGroups}
          initialFavorites={initialFavorites}
          initialStockOrder={initialStockOrder}
          initialStages={initialStages}
        />
      )}

      {mergeOpen ? (
        <BoardMergeDialog
          merges={merges}
          customBoards={customBoards}
          customBoardStocks={customBoardStocks}
          stockOptions={stockOptions}
          latestTradeDate={
            viewSnapshot.days[viewSnapshot.days.length - 1]?.date ?? ""
          }
          candidates={mergeCandidates}
          boardLabels={boardLabels}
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
