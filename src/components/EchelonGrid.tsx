"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { EchelonGridData, CellDisplay, GridRow } from "@/lib/types";
import { cellColorClass } from "@/lib/echelon";
import type { ThemeLifecycle } from "@/lib/theme-lifecycle";

const COL_WIDTH = 112;
const LABEL_WIDTH = 200;

function formatDateHeader(iso: string): { mmdd: string; weekday: string } {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  return {
    mmdd: `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    weekday: weekdays[date.getDay()],
  };
}

function CellContent({ cell }: { cell: CellDisplay }) {
  const pct =
    cell.changePct >= 0
      ? `+${cell.changePct.toFixed(2)}%`
      : `${cell.changePct.toFixed(2)}%`;
  return (
    <div className="flex min-h-[52px] flex-col justify-center gap-0.5 px-2 py-1.5">
      <div className="truncate text-sm font-semibold text-zinc-100">
        {cell.name}
      </div>
      {cell.continueDayText ? (
        <div className="text-[11px] text-zinc-400">{cell.continueDayText}</div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {cell.limitUpTime !== "—" ? (
          <span className="rounded bg-zinc-800/80 px-1 text-zinc-300">
            {cell.limitUpTime}
          </span>
        ) : null}
        <span
          className={
            cell.changePct >= 0 ? "text-red-300" : "text-emerald-300"
          }
        >
          {pct}
        </span>
      </div>
    </div>
  );
}

function DataRow({
  row,
  days,
}: {
  row: GridRow;
  days: EchelonGridData["days"];
}) {
  return (
    <div className="flex border-b border-zinc-800/40">
      {days.map((day) => {
        const cell = row.cells[day.date];
        const colors = cell ? cellColorClass(cell) : null;
        return (
          <div
            key={day.date}
            className={`shrink-0 border-r border-zinc-800/40 ${
              colors ? colors.bg : ""
            } ${colors?.ring ?? ""}`}
            style={{ width: COL_WIDTH, flex: "0 0 auto" }}
          >
            {cell ? (
              <CellContent cell={cell} />
            ) : (
              <div className="min-h-[52px]" />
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
};

export function EchelonGrid({ data, themeLifecycles = [] }: Props) {
  const { days, rows } = data;
  const lifecycleMap = useMemo(
    () => new Map(themeLifecycles.map((lc) => [lc.reason, lc])),
    [themeLifecycles]
  );

  const groups = useMemo(() => {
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
      themeName,
      rows: map.get(themeName)!,
    }));
  }, [rows]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const toggleTheme = (themeName: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(themeName)) next.delete(themeName);
      else next.add(themeName);
      return next;
    });
  };

  const expandAll = () => setCollapsed(new Set());
  const collapseAll = () =>
    setCollapsed(new Set(groups.map((g) => g.themeName)));

  const dataWidth = days.length * COL_WIDTH;

  const mainScrollRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const labelScrollRef = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);

  const onMainScroll = useCallback(() => {
    if (syncing.current) return;
    const main = mainScrollRef.current;
    if (!main) return;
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

  return (
    <div className="flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
      {/* 表头行：左角 + 可横滑的日期 */}
      <div className="flex shrink-0 border-b border-zinc-800">
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-r border-zinc-800 bg-zinc-900 px-2 py-2.5 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)]"
          style={{ width: LABEL_WIDTH, flex: `0 0 ${LABEL_WIDTH}px` }}
        >
          <span className="text-xs font-medium text-zinc-500">板块 / 梯队</span>
          <span className="flex gap-1">
            <button
              type="button"
              onClick={expandAll}
              className="rounded px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
            >
              全开
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="rounded px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
            >
              全折
            </button>
          </span>
        </div>
        <div
          ref={headerScrollRef}
          onScroll={onHeaderScroll}
          className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden [-webkit-overflow-scrolling:touch]"
          style={{ scrollbarWidth: "thin" }}
        >
          <div
            className="flex bg-zinc-900/95"
            style={{ width: dataWidth, minWidth: dataWidth }}
          >
            {days.map((day) => {
              const { mmdd, weekday } = formatDateHeader(day.date);
              return (
                <div
                  key={day.date}
                  className="shrink-0 border-r border-zinc-800/80 py-2 text-center"
                  style={{ width: COL_WIDTH, flex: "0 0 auto" }}
                >
                  <div className="text-sm font-medium text-zinc-200">{mmdd}</div>
                  <div className="text-[11px] text-zinc-500">{weekday}</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 主体：左标签纵滑 + 右数据横纵滑 */}
      <div className="flex max-h-[calc(100vh-10rem)] min-h-0 flex-1">
        <div
          ref={labelScrollRef}
          onScroll={onLabelScroll}
          className="shrink-0 overflow-x-hidden overflow-y-auto border-r border-zinc-800 bg-zinc-950 shadow-[4px_0_10px_-4px_rgba(0,0,0,0.6)] [-webkit-overflow-scrolling:touch]"
          style={{
            width: LABEL_WIDTH,
            flex: `0 0 ${LABEL_WIDTH}px`,
            scrollbarWidth: "none",
          }}
        >
          {groups.map((group) => {
            const isCollapsed = collapsed.has(group.themeName);
            const lc = lifecycleMap.get(group.themeName);
            return (
              <section key={group.themeName} className="border-b border-zinc-800/80">
                <button
                  type="button"
                  onClick={() => toggleTheme(group.themeName)}
                  className="flex min-h-[40px] w-full items-center gap-2 bg-zinc-900/90 px-2 py-2 text-left hover:bg-zinc-800/80"
                >
                  <span className="text-xs text-zinc-400" aria-hidden>
                    {isCollapsed ? "▶" : "▼"}
                  </span>
                  <span className="truncate text-sm font-semibold text-amber-400/90">
                    {group.themeName}
                  </span>
                  {lc?.status === "ended" ? (
                    <span
                      className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400"
                      title={
                        lc.leaderAtEnd
                          ? `高标 ${lc.leaderAtEnd.name} 峰值 ${lc.leaderAtEnd.peakPrice.toFixed(2)} → ${lc.leaderAtEnd.lastPrice.toFixed(2)}`
                          : undefined
                      }
                    >
                      已结束
                    </span>
                  ) : null}
                  <span className="text-[11px] text-zinc-600">
                    {group.rows.length}
                  </span>
                </button>
                {!isCollapsed
                  ? group.rows.map((row, indexInGroup) => (
                      <div
                        key={`${row.id}-label`}
                        className="flex min-h-[52px] items-center border-b border-zinc-800/40 py-2 pl-9 pr-3 last:border-b-0"
                      >
                        <div className="text-xs text-zinc-500">
                          第 {indexInGroup + 1} 位
                        </div>
                      </div>
                    ))
                  : null}
              </section>
            );
          })}
        </div>

        <div
          ref={mainScrollRef}
          onScroll={onMainScroll}
          className="min-w-0 flex-1 overflow-auto [-webkit-overflow-scrolling:touch]"
          role="region"
          aria-label="日期数据区，可横向滑动"
        >
          <div style={{ width: dataWidth, minWidth: dataWidth }}>
            {groups.map((group) => {
              const isCollapsed = collapsed.has(group.themeName);
              return (
                <section key={group.themeName} className="border-b border-zinc-800/80">
                  <div className="flex bg-zinc-900/20">
                    {days.map((day) => (
                      <div
                        key={day.date}
                        className="shrink-0 border-r border-zinc-800/30"
                        style={{ width: COL_WIDTH, flex: "0 0 auto" }}
                      >
                        <div className="flex min-h-[40px] items-center justify-center text-[10px] text-zinc-600">
                          {isCollapsed ? "…" : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                  {!isCollapsed
                    ? group.rows.map((row) => (
                        <DataRow key={row.id} row={row} days={days} />
                      ))
                    : null}
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}