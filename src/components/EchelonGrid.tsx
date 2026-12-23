"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BoardMetaSummary,
  EchelonGridData,
  CellDisplay,
  GridRow,
  Recognition,
} from "@/lib/types";
import { cellColorClass, type CellColorClass } from "@/lib/echelon";
import { isMergeBoardKey, mergeGroupKeyOf, type BoardMergeGroup } from "@/lib/board-merge";
import { LIMIT_UP_STYLE_DESCRIPTIONS } from "@/lib/limit-up-style";
import { buildPowerChart } from "@/lib/power-chart";
import type { ThemeLifecycle, ThemeStageLabel } from "@/lib/theme-lifecycle";
import { PowerChart } from "@/components/PowerChart";
import { formatBoardLabel } from "@/lib/board-label";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

const COL_WIDTH = 112;
const LABEL_WIDTH = 164;
/** 分组数超过该阈值时默认全部折叠（真实数据板块较多） */
const DEFAULT_COLLAPSE_GROUP_THRESHOLD = 40;
/** 行数超过该阈值时默认全部折叠（TopN 官方成分多归属数据量大） */
const DEFAULT_COLLAPSE_ROW_THRESHOLD = 600;

const RECOGNITION_OPTIONS: Recognition[] = ["总龙头", "龙头", "卡位", "其他"];

const RECOGNITION_STAR_CLASS: Record<Recognition, string> = {
  总龙头: "text-amber-400",
  龙头: "text-amber-500",
  卡位: "text-sky-400",
  其他: "text-zinc-400",
};

const RECOGNITION_STORAGE_KEY = "echelon-recognition-v1";

function RecognitionStar({ recognition }: { recognition: Recognition }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-3 w-3 shrink-0 ${RECOGNITION_STAR_CLASS[recognition]}`}
      fill="currentColor"
      role="img"
      aria-label={recognition}
    >
      <title>{recognition}</title>
      <path d="M10 1.5l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9L1.5 7.7l5.9-.8L10 1.5z" />
    </svg>
  );
}

const STAGE_CLASS: Record<ThemeStageLabel, string> = {
  "启动": "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "发酵": "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  "加速": "bg-red-500/15 text-red-700 dark:text-red-300",
  "高位分歧1": "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "高位分歧2": "bg-violet-500/20 text-violet-700 dark:text-violet-300",
  "高位分歧3": "bg-violet-500/25 text-violet-700 dark:text-violet-300",
};

function formatDateHeader(iso: string): { dateLabel: string; weekday: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  return {
    dateLabel: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    weekday: weekdays[date.getDay()],
  };
}

function CellContent({
  cell,
  colors,
  recognition,
}: {
  cell: CellDisplay;
  colors: CellColorClass | null;
  recognition?: Recognition;
}) {
  const styleTitle = cell.limitUpBoardStyle
    ? LIMIT_UP_STYLE_DESCRIPTIONS[cell.limitUpBoardStyle]
    : undefined;
  return (
    <div className="flex min-h-[51px] flex-col justify-center gap-0.5 px-2 py-1.5">
      <div
        className={`flex min-w-0 items-center gap-1 text-sm font-semibold leading-tight ${colors?.fg ?? "text-ink"}`}
      >
        <span className="truncate">{cell.name}</span>
        {recognition ? <RecognitionStar recognition={recognition} /> : null}
      </div>
      {cell.subline ? (
        <div
          className={`truncate text-[11px] leading-tight ${
            colors?.subFg ??
            (cell.isLimitUp ? "text-amber-800 dark:text-amber-200" : "text-inkMuted")
          }`}
          title={styleTitle}
        >
          {cell.subline}
        </div>
      ) : null}
    </div>
  );
}

function DataRow({
  row,
  days,
  recognition,
  onOpenRecognition,
}: {
  row: GridRow;
  days: EchelonGridData["days"];
  recognition?: Recognition;
  onOpenRecognition: (row: GridRow, el: HTMLElement) => void;
}) {
  return (
    <div className="flex border-b border-line/40">
      {days.map((day) => {
        const cell = row.cells[day.date];
        const colors = cell ? cellColorClass(cell) : null;
        return (
          <div
            key={day.date}
            className={`shrink-0 border-r border-line/40 ${
              colors ? colors.bg : ""
            } ${colors?.ring ?? ""}`}
            style={{ width: COL_WIDTH, flex: "0 0 auto" }}
          >
            {cell ? (
              <div onClick={(event) => onOpenRecognition(row, event.currentTarget)}>
                <CellContent cell={cell} colors={colors} recognition={recognition} />
              </div>
            ) : (
              <div className="min-h-[51px]" />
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
  /** reason -> date -> 周期阶段（由盘后融合作业生成） */
  themeStages?: Map<string, Map<string, ThemeStageLabel>>;
  /** 过滤维度：全部 / 有辨识度标记 / 仅总龙头与龙头 */
  filter?: "all" | "recognition" | "branch";
  /** 融合产物：当日涨停原因聚类板块按家数降序，分组排序依据 */
  boardOrder?: string[];
  /** 融合产物：板块汇总（今日涨停家数 / 指标 tooltip） */
  boardMeta?: Record<string, BoardMetaSummary>;
  /** 是否在表格上方展示周期演变图 */
  showPower?: boolean;
  /** 生效标记（手动 > 自动），key = `${boardKey}|${thscode}` */
  initialMarks?: Record<string, Recognition>;
  /** 系统自动标记（用于区分来源与恢复自动） */
  autoMarks?: Record<string, Recognition>;
  /** 当前登录用户 id；无用户时降级为本地 localStorage */
  marksUserId?: string | null;
  /** 当前用户的板块合并组：用于在板块标题上标注合并来源 */
  merges?: BoardMergeGroup[];
};

export function EchelonGrid({
  data,
  themeLifecycles = [],
  themeStages,
  filter = "all",
  boardOrder,
  boardMeta,
  showPower = false,
  initialMarks,
  autoMarks,
  marksUserId,
  merges,
}: Props) {
  const { days, rows } = data;
  const mergeByGroupKey = useMemo(() => {
    const map = new Map<string, BoardMergeGroup>();
    for (const group of merges ?? []) map.set(group.groupKey, group);
    return map;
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
    return order.map((themeName) => ({
      key: themeName,
      rows: map.get(themeName)!,
    }));
  }, [rows]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    // 真实数据板块多或行数大时默认折叠，先看板块全景，点击逐个展开
    const themeNames = new Set(rows.map((row) => row.themeName));
    return themeNames.size > DEFAULT_COLLAPSE_GROUP_THRESHOLD ||
      rows.length > DEFAULT_COLLAPSE_ROW_THRESHOLD
      ? themeNames
      : new Set<string>();
  });

  const seenThemes = useRef<Set<string>>(new Set());
  useEffect(() => {
    // 切换时间范围后新出现的板块也默认折叠，避免大范围视图重新展开
    const themeNames = new Set(rows.map((row) => row.themeName));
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
  }, [rows]);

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
  const recognitionLoaded = useRef(false);
  const canPersistRemote = Boolean(
    marksUserId && isSupabaseConfigured()
  );

  useEffect(() => {
    if (canPersistRemote) {
      recognitionLoaded.current = true;
      return;
    }
    try {
      const raw = window.localStorage.getItem(RECOGNITION_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          setRecognition((prev) => ({
            ...(parsed as Record<string, Recognition>),
            ...prev,
          }));
        }
      }
    } catch {
      // 本地标记损坏时忽略
    }
    recognitionLoaded.current = true;
  }, [canPersistRemote]);

  useEffect(() => {
    if (!recognitionLoaded.current || canPersistRemote) return;
    try {
      window.localStorage.setItem(
        RECOGNITION_STORAGE_KEY,
        JSON.stringify(recognition)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }
  }, [recognition, canPersistRemote]);

  const groups = useMemo(() => {
    if (filter === "all") return themeGroups;
    const keep = (row: GridRow) => {
      const mark = recognition[row.id];
      if (!mark) return false;
      return filter === "branch" ? mark === "总龙头" || mark === "龙头" : true;
    };
    return themeGroups
      .map((group) => ({
        key: group.key,
        rows: group.rows.filter(keep),
      }))
      .filter((group) => group.rows.length > 0);
  }, [themeGroups, filter, recognition]);

  /** 按当日涨停家数排名排序；无排名的排最后 */
  const sortedGroups = useMemo(() => {
    if (!boardOrder) return groups;
    const rankByBoard = new Map(boardOrder.map((name, index) => [name, index] as const));
    return [...groups].sort((a, b) => {
      const rankA = rankByBoard.get(a.key) ?? null;
      const rankB = rankByBoard.get(b.key) ?? null;
      if (rankA === null && rankB === null) {
        return a.key.localeCompare(b.key, "zh-Hans-CN");
      }
      if (rankA === null) return 1;
      if (rankB === null) return -1;
      return rankA !== rankB ? rankA - rankB : a.key.localeCompare(b.key, "zh-Hans-CN");
    });
  }, [groups, boardOrder]);

  /** 分组在某日期的周期阶段 */
  const stageForGroup = (groupKey: string, date: string) =>
    themeStages?.get(groupKey)?.get(date);

  /** 分组对应的板块汇总 */
  const metaForGroup = (groupKey: string): BoardMetaSummary | undefined =>
    boardMeta?.[groupKey];

  const powerData = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const group of sortedGroups) {
      const meta = boardMeta?.[group.key];
      labels[group.key] = meta ? formatBoardLabel(meta) : group.key;
    }
    return buildPowerChart({ groups: sortedGroups, days, recognition, labels });
  }, [sortedGroups, days, recognition, boardMeta]);

  const expandAll = () => setCollapsed(new Set());
  const collapseAll = () => setCollapsed(new Set(sortedGroups.map((g) => g.key)));

  const [menu, setMenu] = useState<{
    rowId: string;
    name: string;
    left: number;
    top: number;
  } | null>(null);

  const openRecognitionMenu = useCallback((row: GridRow, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const MENU_WIDTH = 148;
    const MENU_HEIGHT = 208;
    const left = Math.max(
      8,
      Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)
    );
    const top =
      rect.bottom + MENU_HEIGHT > window.innerHeight
        ? Math.max(8, rect.top - MENU_HEIGHT)
        : rect.bottom + 4;
    setMenu({ rowId: row.id, name: row.displayName, left, top });
  }, []);

  const pickRecognition = (value: Recognition | null, restoreAuto = false) => {
    if (!menu) return;
    const rowId = menu.rowId;
    const separator = rowId.lastIndexOf("|");
    const boardKey = separator >= 0 ? rowId.slice(0, separator) : rowId;
    const thscode = separator >= 0 ? rowId.slice(separator + 1) : "";
    const autoValue = autoMarks?.[rowId];
    setRecognition((prev) => {
      const next = { ...prev };
      if (value) next[rowId] = value;
      else if (restoreAuto && autoValue) next[rowId] = autoValue;
      else delete next[rowId];
      return next;
    });
    setMenu(null);

    if (!canPersistRemote || !marksUserId || !thscode) return;
    try {
      const supabase = createClient();
      if (value) {
        void supabase
          .from("board_user_marks")
          .upsert(
            {
              user_id: marksUserId,
              board_key: boardKey,
              thscode,
              mark: value,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "user_id,board_key,thscode" }
          )
          .then(({ error }) => {
            if (error) console.warn("[marks] 保存手动标记失败：", error.message);
          });
      } else {
        void supabase
          .from("board_user_marks")
          .delete()
          .eq("user_id", marksUserId)
          .eq("board_key", boardKey)
          .eq("thscode", thscode)
          .then(({ error }) => {
            if (error) console.warn("[marks] 清除手动标记失败：", error.message);
          });
      }
    } catch (error) {
      console.warn(
        "[marks] 标记写入异常：",
        error instanceof Error ? error.message : error
      );
    }
  };

  const dataWidth = days.length * COL_WIDTH;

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
    setDragging(true);
    // 不在按下时立即捕获指针，否则单元格等子元素的 click 不会触发
  };

  const onDragMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    if (!state.moved && Math.abs(dx) > 3) {
      state.moved = true;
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
      main.scrollLeft = main.scrollWidth;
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
  }, [dataWidth]);

  return (
    <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-canvas">
      {/* 夺权图：显示时撑开高度，整个表格随之下移 */}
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
          className="flex shrink-0 items-center justify-between gap-2 border-r border-line bg-surface px-2 py-2.5 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)]"
          style={{ width: LABEL_WIDTH, flex: `0 0 ${LABEL_WIDTH}px` }}
        >
          <span className="text-xs font-medium text-inkMuted">板块 / 梯队</span>
          <span className="flex gap-1">
            <button
              type="button"
              onClick={expandAll}
              className="rounded px-1.5 py-0.5 text-[10px] text-inkMuted hover:bg-line hover:text-ink"
            >
              全开
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="rounded px-1.5 py-0.5 text-[10px] text-inkMuted hover:bg-line hover:text-ink"
            >
              全折
            </button>
          </span>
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
            {days.map((day) => {
              const { dateLabel, weekday } = formatDateHeader(day.date);
              return (
                <div
                  key={day.date}
                  className="shrink-0 border-r border-line/80 py-2 text-center"
                  style={{ width: COL_WIDTH, flex: "0 0 auto" }}
                >
                  <div className="text-xs font-medium text-ink">{dateLabel}</div>
                  <div className="text-[11px] text-inkMuted">{weekday}</div>
                </div>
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
        {filter !== "all" && groups.length === 0 ? (
          <div className="flex-1 px-6 py-16 text-center">
            <p className="text-sm text-inkMuted">
              {filter === "branch" ? "暂无龙头类标记" : "暂无辨识度标记"}
            </p>
            <p className="mt-2 text-xs text-inkDim">
              将筛选切回「全部」，点击股票即可标记总龙头 / 龙头 / 卡位。
            </p>
          </div>
        ) : (
          <>
        <div
          ref={labelScrollRef}
          onScroll={onLabelScroll}
          className="shrink-0 overflow-x-hidden overflow-y-auto border-r border-line bg-canvas shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)] [-webkit-overflow-scrolling:touch]"
          style={{
            width: LABEL_WIDTH,
            flex: `0 0 ${LABEL_WIDTH}px`,
            scrollbarWidth: "none",
          }}
        >
          {sortedGroups.map((group, groupIndex) => {
            const isCollapsed = collapsed.has(group.key);
            const meta = metaForGroup(group.key);
            const lc = lifecycleMap.get(group.key);
            const boardName = meta?.name ?? group.key;
            const startDate = meta?.startDate ?? lc?.startDate;
            const mergeGroup = isMergeBoardKey(group.key)
              ? mergeByGroupKey.get(mergeGroupKeyOf(group.key))
              : undefined;
            return (
              <section key={group.key} className="border-b border-line/80">
                <button
                  type="button"
                  onClick={() => toggleTheme(group.key)}
                  className="flex h-10 w-full flex-col justify-center gap-0.5 overflow-hidden bg-surface/90 px-2 text-left hover:bg-line/80"
                >
                  <span className="flex w-full min-w-0 items-center gap-1.5">
                    <span className="shrink-0 text-xs text-inkMuted" aria-hidden>
                      {isCollapsed ? "▶" : "▼"}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate text-sm font-semibold text-amber-800 dark:text-accent"
                      title={
                        mergeGroup
                          ? `${formatBoardLabel(meta)}｜合并自：${mergeGroup.boardKeys.join("、")}`
                          : meta
                            ? formatBoardLabel(meta)
                            : group.key
                      }
                    >
                      {boardName}
                    </span>
                    {lc?.status === "ended" ? (
                      <span
                        className="shrink-0 whitespace-nowrap rounded bg-line px-1 py-0.5 text-[10px] text-inkMuted"
                        title={
                          lc.leaderAtEnd
                            ? `高标 ${lc.leaderAtEnd.name} 峰值 ${lc.leaderAtEnd.peakPrice.toFixed(2)} → ${lc.leaderAtEnd.lastPrice.toFixed(2)}`
                            : undefined
                        }
                      >
                        已结束
                      </span>
                    ) : null}
                    {meta ? (
                      <span
                        className="shrink-0 whitespace-nowrap text-[11px] font-medium text-inkMuted"
                        title={`今日涨停 ${meta.latestCount} 家 · 最高 ${meta.latestMaxBoard} 板 · 活口 ${meta.latestAliveCount} · 封板率 ${Math.round(meta.latestSealRate * 100)}% · 跟踪 ${group.rows.length} 只`}
                      >
                        今日 {meta.latestCount}
                      </span>
                    ) : (
                      <span className="shrink-0 whitespace-nowrap text-[11px] text-inkMuted">
                        {group.rows.length}
                      </span>
                    )}
                  </span>
                  {startDate || mergeGroup ? (
                    <span className="truncate pl-4 text-[10px] leading-3 text-inkDim">
                      {mergeGroup ? `合并 ${mergeGroup.boardKeys.length} 个板块` : ""}
                      {mergeGroup && startDate ? " · " : ""}
                      {startDate ? `创建于 ${startDate}` : ""}
                    </span>
                  ) : null}
                </button>
                {!isCollapsed
                  ? group.rows.map((row, indexInGroup) => {
                      const mark = recognition[row.id];
                      return (
                        <div
                          key={`${row.id}-label`}
                          onClick={(event) =>
                            openRecognitionMenu(row, event.currentTarget)
                          }
                          className="flex min-h-[52px] cursor-pointer flex-col justify-center border-b border-line/40 py-1.5 pl-9 pr-2 last:border-b-0 hover:bg-line/40"
                          title={`${row.displayName} ${row.thscode}（点击标记辨识度）`}
                        >
                          <div className="flex min-w-0 items-center gap-1 text-xs font-medium text-ink">
                            <span className="truncate">{row.displayName}</span>
                            {mark ? <RecognitionStar recognition={mark} /> : null}
                          </div>
                          <div className="text-[10px] text-inkDim">
                            {filter !== "all" && mark
                              ? `${mark} · ${row.thscode.slice(0, 6)}`
                              : `${
                                  indexInGroup === 0 ? "龙头" : `第 ${indexInGroup + 1} 梯`
                                } · ${row.thscode.slice(0, 6)}`}
                          </div>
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
              return (
                <section key={group.key} className="border-b border-line/80">
                  <div className="flex bg-surface/20">
                    {days.map((day) => {
                      const stage = stageForGroup(group.key, day.date);
                      return (
                        <div
                          key={day.date}
                          className="shrink-0 border-r border-line/30"
                          style={{ width: COL_WIDTH, flex: "0 0 auto" }}
                        >
                          <div className="flex h-10 items-center justify-center px-1 text-[10px] text-inkDim">
                            {stage ? (
                              <span
                                className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium ${STAGE_CLASS[stage]}`}
                              >
                                {stage}
                              </span>
                            ) : isCollapsed ? (
                              "…"
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {!isCollapsed
                    ? group.rows.map((row) => (
                        <DataRow
                          key={row.id}
                          row={row}
                          days={days}
                          recognition={recognition[row.id]}
                          onOpenRecognition={openRecognitionMenu}
                        />
                      ))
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
            onClick={() => setMenu(null)}
            aria-hidden
          />
          <div
            className="fixed z-50 w-[148px] overflow-hidden rounded-lg border border-line bg-surface p-1 shadow-xl"
            style={{ left: menu.left, top: menu.top }}
            role="menu"
            aria-label="标记辨识度"
          >
            <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-inkDim">
              <span>辨识度类型</span>
              {recognition[menu.rowId] ? (
                <span className="rounded bg-line px-1 py-0.5 text-[9px] font-normal text-inkMuted">
                  {autoMarks?.[menu.rowId] &&
                  recognition[menu.rowId] === autoMarks[menu.rowId]
                    ? "自动"
                    : "手动"}
                </span>
              ) : null}
            </div>
            <div className="truncate px-2 pb-1 text-[10px] text-inkDim/70">
              {menu.name}
            </div>
            {RECOGNITION_OPTIONS.map((option) => {
              const active = recognition[menu.rowId] === option;
              return (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => pickRecognition(option)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${
                    active
                      ? "bg-line/80 font-medium text-ink"
                      : "text-inkMuted hover:bg-line/60 hover:text-ink"
                  }`}
                >
                  <RecognitionStar recognition={option} />
                  {option}
                </button>
              );
            })}
            {autoMarks?.[menu.rowId] &&
            recognition[menu.rowId] !== autoMarks[menu.rowId] ? (
              <button
                type="button"
                onClick={() => pickRecognition(null, true)}
                className="mt-0.5 flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-inkMuted hover:bg-line/60 hover:text-ink"
              >
                恢复自动
              </button>
            ) : null}
            {recognition[menu.rowId] ? (
              <button
                type="button"
                onClick={() => pickRecognition(null)}
                className="mt-0.5 flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-inkMuted hover:bg-line/60 hover:text-ink"
              >
                清除标记
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
