"use client";

import { useEffect, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  WATCH_POLL_INTERVAL_MS,
  WATCH_SELECTION_STORAGE_KEY,
  WATCH_STYLE_OPTIONS,
  WATCH_STYLE_STORAGE_KEY,
  WATCH_WIDGET_WIDTH,
  buildWatchGroups,
  buildWatchRows,
  isSupportedWatchStyle,
  normalizeWatchSelection,
  stockSelectionKey,
  watchWidgetHeight,
  type WatchBoardGroup,
  type WatchRow,
  type WatchSelection,
  type WatchSession,
  type WatchStyle,
  type WatchStyleOption,
} from "@/lib/watch/watch";
import {
  CUSTOM_BOARDS_STORAGE_KEY,
  MERGE_STORAGE_KEY,
  normalizeMergeGroups,
  type BoardMergeGroup,
  type CustomBoardStockRecord,
  type UserCustomBoard,
} from "@/lib/board-merge";
import { loadLocalTrackedState } from "@/lib/tracked-boards";
import { switchWorkbenchTab } from "@/lib/workbench-tabs";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { normalizeRecognition } from "@/lib/types";
import type {
  Recognition,
  TrackedBoard,
  TrackedBoardStock,
} from "@/lib/types";
import { WatchWidget } from "@/components/watch/WatchWidget";

/** 本地模式下的辨识度标记存储键（与板块跟踪页 EchelonGrid 一致） */
const LOCAL_RECOGNITION_STORAGE_KEY = "echelon-recognition-v1";

/** 辨识度标签配色（与板块跟踪页 EchelonGrid 一致） */
const RECOGNITION_TAG_CLASS: Record<Recognition, string> = {
  总龙头: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  板块龙: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  卡位龙1: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  卡位龙2: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  卡位龙3: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

type DocumentPictureInPicture = {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
};
type WindowWithPip = Window & {
  documentPictureInPicture?: DocumentPictureInPicture;
};

type Props = {
  trackedBoards: TrackedBoard[];
  trackedStocks: TrackedBoardStock[];
  stockPricesByDay: Parameters<typeof buildWatchGroups>[0]["stockPricesByDay"];
  /** 板块跟踪的辨识度标记（龙头等），用于小窗黄色圆圈 */
  initialMarks?: Record<string, Recognition>;
  /** 当前登录用户 id；无用户时降级为读本地跟踪数据 */
  userId: string | null;
  latestDate: string;
};

const EMPTY_SELECTION: WatchSelection = { boards: [], stocks: [] };

/** 画中画小窗及其 React Root 挂在模块级：切换左侧 tab 时不关闭小窗 */
let pipWindow: Window | null = null;
let pipRoot: Root | null = null;

/** 按内容区所需高度调整画中画窗口：resizeTo 按外框尺寸算，需要补上标题栏/边框占用，避免行被裁掉 */
function resizePipWindow(win: Window, rows: WatchRow[]) {
  const contentHeight = watchWidgetHeight(rows);
  try {
    const chromeHeight = Math.max(0, (win.outerHeight ?? 0) - (win.innerHeight ?? 0));
    const chromeWidth = Math.max(0, (win.outerWidth ?? 0) - (win.innerWidth ?? 0));
    win.resizeTo(WATCH_WIDGET_WIDTH + chromeWidth, contentHeight + chromeHeight);
  } catch {
    // 无法调整尺寸时忽略
  }
}

export function WatchAssistant({
  trackedBoards,
  trackedStocks,
  stockPricesByDay,
  initialMarks,
  userId,
  latestDate,
}: Props) {
  const canPersist = Boolean(userId && isSupabaseConfigured());
  const [boards, setBoards] = useState<TrackedBoard[]>(trackedBoards);
  const [stocks, setStocks] = useState<TrackedBoardStock[]>(trackedStocks);
  const [marks, setMarks] = useState<Record<string, Recognition>>(
    initialMarks ?? {}
  );
  const [localHydrated, setLocalHydrated] = useState(false);
  /** 与板块跟踪页一致的用户视角：临时合并组、自定义板块（永久合并）与手动股票 */
  const [merges, setMerges] = useState<BoardMergeGroup[]>([]);
  const [customBoards, setCustomBoards] = useState<UserCustomBoard[]>([]);
  const [customBoardStocks, setCustomBoardStocks] = useState<
    CustomBoardStockRecord[]
  >([]);
  const [style, setStyle] = useState<WatchStyle>("todo");
  const [search, setSearch] = useState("");
  /** 左侧板块列表当前选中的板块，右侧展示该板块的股票 */
  const [activeBoardKey, setActiveBoardKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<WatchSelection>(EMPTY_SELECTION);
  const [selectionHydrated, setSelectionHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pipOpen, setPipOpen] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(WATCH_STYLE_STORAGE_KEY);
      if (isSupportedWatchStyle(raw)) setStyle(raw);
      const selectionRaw = window.localStorage.getItem(WATCH_SELECTION_STORAGE_KEY);
      if (selectionRaw) {
        setSelection(normalizeWatchSelection(JSON.parse(selectionRaw)));
      }
    } catch {
      // 隐私模式等无法读取时忽略
    }
    setSelectionHydrated(true);
    setPipSupported(Boolean((window as WindowWithPip).documentPictureInPicture));
    if (pipWindow && !pipWindow.closed) setPipOpen(true);
  }, []);

  useEffect(() => {
    if (!selectionHydrated) return;
    try {
      window.localStorage.setItem(
        WATCH_SELECTION_STORAGE_KEY,
        JSON.stringify(selection)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [selection, selectionHydrated]);

  useEffect(() => {
    if (canPersist || localHydrated) return;
    const local = loadLocalTrackedState();
    setBoards(local.boards);
    setStocks(local.stocks);
    // 本地模式：辨识度标记也存 localStorage，用于区分小窗里的龙头圆圈
    try {
      const raw = window.localStorage.getItem(LOCAL_RECOGNITION_STORAGE_KEY);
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
          setMarks((prev) => ({ ...restored, ...prev }));
        }
      }
    } catch {
      // 本地标记损坏时忽略
    }
    setLocalHydrated(true);
  }, [canPersist, localHydrated]);

  // 读取板块跟踪页保存的合并配置（同一浏览器共享），让盯盘按用户合并后的板块视角展示
  useEffect(() => {
    try {
      const mergeRaw = window.localStorage.getItem(MERGE_STORAGE_KEY);
      if (mergeRaw) {
        setMerges(
          normalizeMergeGroups(JSON.parse(mergeRaw)).filter(
            (item) => !item.permanent
          )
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
  }, []);

  const groups = useMemo(
    () =>
      buildWatchGroups({
        trackedBoards: boards,
        trackedStocks: stocks,
        stockPricesByDay,
        merges,
        customBoards,
        customBoardStocks,
        marks,
      }),
    [
      boards,
      stocks,
      stockPricesByDay,
      merges,
      customBoards,
      customBoardStocks,
      marks,
    ]
  );

  const rows = useMemo(
    () => buildWatchRows({ groups, selection }),
    [groups, selection]
  );

  const session = useMemo<WatchSession>(
    () => ({
      origin: typeof window !== "undefined" ? window.location.origin : "",
      pollIntervalMs: WATCH_POLL_INTERVAL_MS,
      rows,
    }),
    [rows]
  );

  // 勾选范围变化时同步刷新已打开的小窗（重新打开才需要用户手势，更新内容不需要）
  useEffect(() => {
    if (!pipWindow || pipWindow.closed || !pipRoot) return;
    resizePipWindow(pipWindow, session.rows);
    pipRoot.render(<WatchWidget session={session} />);
  }, [session]);

  const filteredGroups = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return groups;
    return groups.flatMap((group) => {
      const boardMatch = group.boardLabel.toLowerCase().includes(keyword);
      const stocksInGroup = boardMatch
        ? group.stocks
        : group.stocks.filter((stock) =>
            [stock.stockName, stock.ticker, stock.thscode].some((field) =>
              field.toLowerCase().includes(keyword)
            )
          );
      return boardMatch || stocksInGroup.length > 0
        ? [{ ...group, stocks: stocksInGroup }]
        : [];
    });
  }, [groups, search]);

  const activeGroup = useMemo(() => {
    if (filteredGroups.length === 0) return null;
    return (
      filteredGroups.find((group) => group.boardKey === activeBoardKey) ??
      filteredGroups[0]
    );
  }, [filteredGroups, activeBoardKey]);

  const excludedBoards = useMemo(() => new Set(selection.boards), [selection]);
  const excludedStocks = useMemo(() => new Set(selection.stocks), [selection]);

  /** 板块行的三态：全部（板块与所有股票都已勾选）/ 部分 / 全不选 */
  const boardState = (group: WatchBoardGroup) => {
    const boardIncluded = !excludedBoards.has(group.boardKey);
    const includedStocks = group.stocks.filter(
      (stock) => !excludedStocks.has(stockSelectionKey(group.boardKey, stock.thscode))
    ).length;
    return {
      all: boardIncluded && includedStocks === group.stocks.length,
      none: !boardIncluded && includedStocks === 0,
    };
  };

  const toggleBoard = (group: WatchBoardGroup) => {
    const { all } = boardState(group);
    const keys = group.stocks.map((stock) =>
      stockSelectionKey(group.boardKey, stock.thscode)
    );
    setSelection((prev) => {
      if (all) {
        return {
          boards: [...prev.boards.filter((key) => key !== group.boardKey), group.boardKey],
          stocks: [...new Set([...prev.stocks, ...keys])],
        };
      }
      return {
        boards: prev.boards.filter((key) => key !== group.boardKey),
        stocks: prev.stocks.filter((key) => !keys.includes(key)),
      };
    });
  };

  const toggleStock = (boardKey: string, thscode: string) => {
    const key = stockSelectionKey(boardKey, thscode);
    setSelection((prev) => {
      if (prev.stocks.includes(key)) {
        return { ...prev, stocks: prev.stocks.filter((item) => item !== key) };
      }
      // 勾选股票时自动恢复其所属板块（板块被取消勾选时其任务整体隐藏）
      return {
        boards: prev.boards.filter((item) => item !== boardKey),
        stocks: [...prev.stocks, key],
      };
    });
  };

  /** 板块内已标记辨识度的股票（总龙头/板块龙/卡位龙1~3） */
  const leadersInGroup = (group: WatchBoardGroup) =>
    group.stocks.filter((stock) => stock.isLeader);

  /** 该板块当前是否处于「只选辨识度」：板块勾选、辨识度股票全选、其余股票全不选 */
  const isLeadersOnly = (group: WatchBoardGroup) => {
    if (leadersInGroup(group).length === 0) return false;
    if (excludedBoards.has(group.boardKey)) return false;
    return group.stocks.every((stock) => {
      const excluded = excludedStocks.has(
        stockSelectionKey(group.boardKey, stock.thscode)
      );
      return stock.isLeader ? !excluded : excluded;
    });
  };

  /** 只盯该板块的辨识度股票；再次点击恢复该板块全部股票 */
  const toggleLeadersOnly = (group: WatchBoardGroup) => {
    const leaders = leadersInGroup(group);
    if (leaders.length === 0) return;
    const active = isLeadersOnly(group);
    const leaderKeys = leaders.map((stock) =>
      stockSelectionKey(group.boardKey, stock.thscode)
    );
    const otherKeys = group.stocks
      .filter((stock) => !stock.isLeader)
      .map((stock) => stockSelectionKey(group.boardKey, stock.thscode));
    setSelection((prev) => {
      if (active) {
        const allKeys = new Set([...leaderKeys, ...otherKeys]);
        return {
          boards: prev.boards.filter((key) => key !== group.boardKey),
          stocks: prev.stocks.filter((key) => !allKeys.has(key)),
        };
      }
      return {
        boards: prev.boards.filter((key) => key !== group.boardKey),
        stocks: [
          ...new Set([
            ...prev.stocks.filter((key) => !leaderKeys.includes(key)),
            ...otherKeys,
          ]),
        ],
      };
    });
  };

  const unselectAll = () =>
    setSelection({
      boards: groups.map((group) => group.boardKey),
      stocks: groups.flatMap((group) =>
        group.stocks.map((stock) => stockSelectionKey(group.boardKey, stock.thscode))
      ),
    });

  const chooseStyle = (option: WatchStyleOption) => {
    if (!option.supported) return;
    setStyle(option.id);
    try {
      window.localStorage.setItem(WATCH_STYLE_STORAGE_KEY, option.id);
    } catch {
      // 隐私模式等无法写入时忽略
    }
  };

  const handleConfirm = () => {
    if (rows.length === 0) return;
    setError(null);

    const existingWindow = pipWindow;
    const existingRoot = pipRoot;
    if (existingWindow && !existingWindow.closed && existingRoot) {
      existingRoot.render(<WatchWidget session={session} />);
      resizePipWindow(existingWindow, rows);
      existingWindow.focus();
      setPipOpen(true);
      return;
    }

    const pip = (window as WindowWithPip).documentPictureInPicture;
    if (!pip) {
      setError("当前浏览器不支持画中画小窗，请使用 Chrome / Edge 桌面版");
      return;
    }

    let request: Promise<Window>;
    try {
      // 必须在用户点击的同步执行路径里调用，保留用户手势
      request = pip.requestWindow({
        width: WATCH_WIDGET_WIDTH,
        height: watchWidgetHeight(rows) + 72,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "打开小窗失败");
      return;
    }

    void request
      .then((win) => {
        win.document.title = "今日待办";
        win.document.documentElement.lang = "zh-CN";
        win.document.body.style.cssText =
          "margin:0;height:100vh;overflow:hidden;background:#1c1c1e";
        const container = win.document.createElement("div");
        container.style.cssText = "height:100vh;width:100vw;overflow:hidden";
        win.document.body.appendChild(container);
        const root = createRoot(container);
        root.render(<WatchWidget session={session} />);
        pipWindow = win;
        pipRoot = root;
        resizePipWindow(win, rows);
        setPipOpen(true);
        setError(null);
        win.addEventListener(
          "pagehide",
          () => {
            if (pipRoot === root) {
              pipRoot = null;
              try {
                root.unmount();
              } catch {
                // 已卸载时忽略
              }
            }
            if (pipWindow === win) {
              pipWindow = null;
            }
            setPipOpen(false);
          },
          { once: true }
        );
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "打开小窗失败");
      });
  };

  const selectedStockCount = rows.filter((row) => row.kind === "stock").length;
  const selectedBoardCount = rows.length - selectedStockCount;
  const confirmDisabled = rows.length === 0 || !pipSupported;

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-canvas px-3 py-2">
        <h2 className="shrink-0 text-xs font-medium text-ink">助手风格</h2>
        <div className="flex items-center gap-1.5">
          {WATCH_STYLE_OPTIONS.map((option) => {
            const active = style === option.id;
            const disabled = !option.supported;
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                title={option.description}
                onClick={() => chooseStyle(option)}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs leading-4 transition-colors ${
                  disabled
                    ? "cursor-not-allowed border-line/60 bg-surface/40 text-inkDim opacity-70"
                    : active
                      ? "border-accent/40 bg-accent/10 text-accent"
                      : "border-line text-ink hover:bg-surface"
                }`}
              >
                <span className="font-medium">{option.label}</span>
                {disabled ? (
                  <span className="rounded bg-line px-1 py-0.5 text-[10px] leading-none text-inkDim">
                    暂不支持
                  </span>
                ) : active ? (
                  <span className="rounded bg-accent/15 px-1 py-0.5 text-[10px] leading-none text-accent">
                    当前使用
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <span
          className="min-w-0 flex-1 truncate text-[11px] text-inkMuted"
          title={WATCH_STYLE_OPTIONS.find((option) => option.id === style)?.description}
        >
          {WATCH_STYLE_OPTIONS.find((option) => option.id === style)?.description}
        </span>
      </div>

      <div className="flex min-h-0 flex-col gap-3 rounded-lg border border-line bg-canvas p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-sm font-medium text-ink">自动盯盘范围</h2>
            <p className="text-xs leading-5 text-inkMuted">
              来自「板块跟踪」的板块与股票，与跟踪页同一视角（临时合并、自定义板块均按用户合并后的板块展示），默认全部勾选；小窗中板块用「跟进 + 板块名」伪装成待办事项、股票用「股票名 + 对接/整理…」伪装成任务，取消勾选的板块会连同其股票一起停止盯盘；板块行右侧可点「选中辨识度」，只盯该板块在跟踪页标记了辨识度（总龙头/板块龙/卡位龙）的股票。
              小窗只显示别名和数字，股票现价在交易时段每 3 秒刷新（接口限流时自动退避），板块为最新盘后简略数据
              {latestDate ? `（${latestDate}）` : ""}。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-[11px] text-inkDim">
              已勾选 {selectedStockCount} 只股票 · {selectedBoardCount} 个板块
            </span>
            <button
              type="button"
              onClick={() => setSelection(EMPTY_SELECTION)}
              className="rounded-md border border-line px-2 py-1 text-xs leading-4 text-inkMuted transition-colors hover:bg-surface"
            >
              全选
            </button>
            <button
              type="button"
              onClick={unselectAll}
              className="rounded-md border border-line px-2 py-1 text-xs leading-4 text-inkMuted transition-colors hover:bg-surface"
            >
              取消全部
            </button>
          </div>
        </div>

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索板块 / 股票名称 / 代码"
          className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none placeholder:text-inkDim focus:border-accent/50"
        />

        {groups.length === 0 ? (
          <p className="rounded-md border border-line px-3 py-6 text-center text-xs text-inkDim">
            暂无正在跟踪的板块，请先到
            <a
              href="/workbench/tracked"
              onClick={(event) => {
                event.preventDefault();
                switchWorkbenchTab({ tab: "tracked" });
              }}
              className="mx-1 text-accent underline-offset-2 hover:underline"
            >
              板块跟踪
            </a>
            添加
          </p>
        ) : filteredGroups.length === 0 ? (
          <p className="rounded-md border border-line px-3 py-6 text-center text-xs text-inkDim">
            没有匹配的板块或股票
          </p>
        ) : (
          <div className="grid gap-2 md:grid-cols-[220px_minmax(0,1fr)]">
            {/* 左侧：板块列表 */}
            <ul className="max-h-48 divide-y divide-line/60 overflow-y-auto rounded-md border border-line md:h-80 md:max-h-none">
              {filteredGroups.map((group) => {
                const state = boardState(group);
                const active = activeGroup?.boardKey === group.boardKey;
                const includedCount = group.stocks.filter(
                  (stock) =>
                    !excludedStocks.has(stockSelectionKey(group.boardKey, stock.thscode))
                ).length;
                return (
                  <li key={group.boardKey}>
                    <div
                      onClick={() => setActiveBoardKey(group.boardKey)}
                      className={`flex cursor-pointer items-center gap-2 px-2 py-1.5 transition-colors ${
                        active ? "bg-accent/10" : "hover:bg-surface"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={state.all}
                        ref={(el) => {
                          if (el) el.indeterminate = !state.all && !state.none;
                        }}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleBoard(group)}
                        className="h-3.5 w-3.5 shrink-0 accent-accent"
                      />
                      <span
                        className={`min-w-0 flex-1 truncate text-xs font-medium ${
                          active ? "text-accent" : "text-ink"
                        }`}
                      >
                        {group.boardLabel}
                      </span>
                      <span className="shrink-0 text-[11px] text-inkDim">
                        {includedCount}/{group.stocks.length}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* 右侧：当前板块的股票 */}
            {activeGroup ? (() => {
              // 搜索时列表只展示匹配股票，「选中辨识度」需按完整板块计算
              const fullGroup =
                groups.find((item) => item.boardKey === activeGroup.boardKey) ??
                activeGroup;
              const leaders = leadersInGroup(fullGroup);
              const leadersOnly = isLeadersOnly(fullGroup);
              const brief = activeGroup.boardBrief;
              return (
                <div className="flex max-h-80 flex-col overflow-hidden rounded-md border border-line md:h-80 md:max-h-none">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/60 px-2 py-1.5">
                    <span className="truncate text-xs font-medium text-ink">
                      {activeGroup.boardLabel}
                    </span>
                    {brief ? (
                      <span className="shrink-0 text-[11px] text-inkDim">
                        涨停 {brief.limitUpCount} · 最高 {brief.maxBoard} 板 · 活口 {brief.aliveCount}
                      </span>
                    ) : null}
                    {leaders.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => toggleLeadersOnly(fullGroup)}
                        aria-pressed={leadersOnly}
                        title={
                          leadersOnly
                            ? "再次点击恢复该板块全部股票"
                            : `只盯该板块标记了辨识度的 ${leaders.length} 只股票`
                        }
                        className={`ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[10px] leading-4 transition-colors ${
                          leadersOnly
                            ? "border-accent/40 bg-accent/10 text-accent"
                            : "border-line text-inkMuted hover:text-ink"
                        }`}
                      >
                        选中辨识度（{leaders.length}）
                      </button>
                    ) : null}
                  </div>
                  {activeGroup.stocks.length === 0 ? (
                    <p className="px-3 py-4 text-center text-[11px] text-inkDim">
                      该板块暂无生效股票
                    </p>
                  ) : (
                    <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto">
                      {activeGroup.stocks.map((stock) => {
                        const key = stockSelectionKey(activeGroup.boardKey, stock.thscode);
                        return (
                          <li key={key}>
                            <label className="flex cursor-pointer items-center gap-2 px-2 py-1 text-xs text-ink hover:bg-surface">
                              <input
                                type="checkbox"
                                checked={!excludedStocks.has(key)}
                                onChange={() =>
                                  toggleStock(activeGroup.boardKey, stock.thscode)
                                }
                                className="h-3.5 w-3.5 shrink-0 accent-accent"
                              />
                              <span className="truncate">{stock.stockName}</span>
                              <span className="shrink-0 text-[11px] text-inkDim">
                                {stock.ticker}
                              </span>
                              {stock.recognition ? (
                                <span
                                  className={`shrink-0 rounded px-1 text-[10px] leading-4 ${RECOGNITION_TAG_CLASS[stock.recognition]}`}
                                >
                                  {stock.recognition}
                                </span>
                              ) : null}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })() : null}
          </div>
        )}

        {!pipSupported ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-600">
            当前浏览器不支持画中画小窗，请使用 Chrome / Edge 桌面版
          </p>
        ) : null}

        {error ? (
          <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1.5 text-xs text-red-500">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          {pipOpen ? (
            <span className="mr-auto text-[11px] text-inkDim">便签小窗已打开，勾选变化会自动同步</span>
          ) : rows.length === 0 ? (
            <span className="mr-auto text-[11px] text-inkDim">请至少勾选一个板块或股票</span>
          ) : null}
          <button
            type="button"
            onClick={handleConfirm}
            disabled={confirmDisabled}
            className="rounded-md border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs leading-4 text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {pipOpen ? "显示小窗" : "打开便签小窗"}
          </button>
        </div>
      </div>
    </section>
  );
}
