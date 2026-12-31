"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BoardDiscoveryWorkbench } from "@/components/BoardDiscoveryWorkbench";
import { TrackedBoardsWorkbench } from "@/components/TrackedBoardsWorkbench";
import { DailyNotesWorkbench } from "@/components/workbench/DailyNotesWorkbench";
import { WatchAssistant } from "@/components/watch/WatchAssistant";
import {
  loadBoardsTabDataAction,
  loadNotesTabDataAction,
} from "@/app/workbench/tabs-actions";
import type { BoardsWorkspaceData } from "@/lib/boards/queries";
import type { NotesWorkspaceData } from "@/lib/notes/server";
import {
  WORKBENCH_TABS,
  setActiveWorkbenchTab,
  subscribeWorkbenchTabSwitch,
  type WorkbenchTabKey,
} from "@/lib/workbench-tabs";

type Props = {
  initialTab: WorkbenchTabKey;
  /** 入口 tab 属于板块组（发现/跟踪/盯盘）时由页面传入 */
  boardsData: BoardsWorkspaceData | null;
  /** 入口 tab 是每日复盘时由页面传入 */
  notesData: NotesWorkspaceData | null;
  /** 入口为板块跟踪时的 ?board= */
  focusBoardId?: string;
};

type TabStatus = "idle" | "loading" | "ready" | "error";

function createInitialStatus(
  initialTab: WorkbenchTabKey
): Record<WorkbenchTabKey, TabStatus> {
  const base: Record<WorkbenchTabKey, TabStatus> = {
    discover: "idle",
    tracked: "idle",
    notes: "idle",
    watch: "idle",
  };
  base[initialTab] = "ready";
  return base;
}

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="h-6 w-44 animate-pulse rounded bg-line/60" />
      <div className="h-[420px] animate-pulse rounded-lg border border-line bg-surface/60" />
    </div>
  );
}

function TabLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
      <p className="text-sm text-red-500">加载数据失败，请稍后重试</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 rounded-md border border-line px-3 py-1.5 text-xs text-inkMuted transition-colors hover:text-ink"
      >
        重试
      </button>
    </section>
  );
}

/**
 * 工作台左侧 4 个 tab 的单容器客户端 Tabs 保活：
 * - 每个 tab 首次激活时现查数据（入口 tab 由服务端页面传入），随后挂载并常驻；
 * - 切 tab 只切显示（隐藏面板 absolute + invisible + inert），状态、DOM、滚动位置保留；
 * - 已打开过的 tab 再切回不发请求。
 */
export function WorkbenchTabs({
  initialTab,
  boardsData,
  notesData,
  focusBoardId: initialFocusBoardId,
}: Props) {
  const [activeTab, setActiveTab] = useState<WorkbenchTabKey>(initialTab);
  const [tabStatus, setTabStatus] = useState<Record<WorkbenchTabKey, TabStatus>>(
    () => createInitialStatus(initialTab)
  );
  const [boards, setBoards] = useState<BoardsWorkspaceData | null>(boardsData);
  const [notes, setNotes] = useState<NotesWorkspaceData | null>(notesData);
  const [focusBoardId, setFocusBoardId] = useState<string | null>(
    initialFocusBoardId ?? null
  );

  const activeTabRef = useRef(activeTab);
  const scrollPosRef = useRef<Partial<Record<WorkbenchTabKey, number>>>({});
  const restoreScrollRef = useRef(0);
  const skipRestoreRef = useRef(true);

  const loadGroupData = useCallback(async (tab: WorkbenchTabKey) => {
    setTabStatus((prev) => ({ ...prev, [tab]: "loading" }));
    try {
      if (tab === "notes") {
        const next = await loadNotesTabDataAction();
        setNotes(next);
      } else {
        const next = await loadBoardsTabDataAction();
        setBoards(next);
      }
      setTabStatus((prev) => ({ ...prev, [tab]: "ready" }));
    } catch (err) {
      console.warn(
        "[workbench-tabs] 加载 tab 数据失败：",
        err instanceof Error ? err.message : err
      );
      setTabStatus((prev) => ({ ...prev, [tab]: "error" }));
    }
  }, []);

  const switchTab = useCallback(
    (tab: WorkbenchTabKey, nextFocusBoardId?: string | null) => {
      const prevTab = activeTabRef.current;
      if (tab === prevTab) {
        if (nextFocusBoardId !== undefined) setFocusBoardId(nextFocusBoardId);
        return;
      }
      scrollPosRef.current[prevTab] = window.scrollY;
      restoreScrollRef.current = scrollPosRef.current[tab] ?? 0;
      activeTabRef.current = tab;
      setActiveTab(tab);
      setActiveWorkbenchTab(tab);
      // 离开跟踪 tab 时清空定位 id：下次点同一个板块也能重新触发定位
      setFocusBoardId(
        tab === "tracked" && nextFocusBoardId !== undefined
          ? nextFocusBoardId
          : null
      );
      if (tabStatus[tab] === "idle") void loadGroupData(tab);
    },
    [tabStatus, loadGroupData]
  );

  useEffect(() => {
    setActiveWorkbenchTab(initialTab);
    return () => setActiveWorkbenchTab(null);
  }, [initialTab]);

  useEffect(() => {
    return subscribeWorkbenchTabSwitch((detail) => {
      switchTab(detail.tab, detail.focusBoardId);
    });
  }, [switchTab]);

  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        scrollPosRef.current[activeTabRef.current] = window.scrollY;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    if (skipRestoreRef.current) {
      skipRestoreRef.current = false;
      return;
    }
    const target = restoreScrollRef.current;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo(0, target);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab]);

  const renderTab = (tab: WorkbenchTabKey) => {
    const status = tabStatus[tab];
    if (status === "loading") return <TabSkeleton />;
    if (status === "error") {
      return <TabLoadError onRetry={() => void loadGroupData(tab)} />;
    }
    if (status === "idle") return null;

    if (tab === "notes") {
      if (!notes) return <TabSkeleton />;
      return (
        <DailyNotesWorkbench
          userId={notes.userId}
          storage={notes.storage}
          initialDate={notes.initialDate}
          initialNote={notes.initialNote}
          noteDates={notes.noteDates}
        />
      );
    }

    if (!boards) return <TabSkeleton />;

    if (tab === "discover") {
      return (
        <BoardDiscoveryWorkbench
          registry={boards.registry}
          boardStocks={boards.boardStocks}
          stockPricesByDay={boards.stockPricesByDay}
          marketStatsByDay={boards.marketStatsByDay}
          earliestTradeDate={boards.earliestTradeDate}
          trackedSourceBoardKeys={boards.trackedSourceBoardKeys}
          trackedBoardIdBySource={boards.trackedBoardIdBySource}
          userId={boards.userId}
          onViewTracked={(boardId) => switchTab("tracked", boardId ?? null)}
        />
      );
    }

    if (tab === "tracked") {
      return (
        <TrackedBoardsWorkbench
          initialBoards={boards.trackedBoards}
          initialStocks={boards.trackedStocks}
          stockPricesByDay={boards.stockPricesByDay}
          baseBoardStocks={boards.boardStocks}
          initialMarks={boards.initialMarks}
          initialStages={boards.initialStages}
          initialStockOrder={boards.initialStockOrder}
          initialBoardOrder={boards.initialBoardOrder}
          userId={boards.userId}
          focusBoardId={focusBoardId ?? undefined}
          onViewDiscover={() => switchTab("discover")}
        />
      );
    }

    if (Object.keys(boards.stockPricesByDay).length === 0) {
      return (
        <section className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-sm text-ink">暂无盘后数据</p>
          <p className="mt-2 text-xs text-inkDim">
            请等待定时任务（/api/cron/daily）完成抓取与入库
          </p>
        </section>
      );
    }

    return (
      <WatchAssistant
        trackedBoards={boards.trackedBoards}
        trackedStocks={boards.trackedStocks}
        stockPricesByDay={boards.stockPricesByDay}
        initialMarks={boards.initialMarks}
        userId={boards.userId}
        latestDate={boards.latestTradeDate ?? ""}
      />
    );
  };

  return (
    <div className="relative min-w-0">
      {WORKBENCH_TABS.map(({ key }) => {
        if (tabStatus[key] === "idle") return null;
        const isActive = key === activeTab;
        return (
          <div
            key={key}
            inert={!isActive}
            aria-hidden={!isActive}
            className={
              isActive
                ? "min-w-0"
                : "pointer-events-none invisible absolute left-0 top-0 w-full"
            }
          >
            {renderTab(key)}
          </div>
        );
      })}
    </div>
  );
}
