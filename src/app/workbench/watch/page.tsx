import { WatchAssistant } from "@/components/watch/WatchAssistant";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import { loadGlobalBoardData } from "@/lib/boards/queries";
import { DEFAULT_TIME_RANGE_ID, filterTradingDays } from "@/lib/date-range";
import { buildEchelonGrid } from "@/lib/echelon";
import {
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  findThemeLifecycleOnDate,
  type ThemeLifecycle,
} from "@/lib/theme-lifecycle";
import { buildWatchOptions } from "@/lib/watch/watch";

export const dynamic = "force-dynamic";

export default async function WatchPage() {
  const boardData = await loadGlobalBoardData();
  const snapshot = buildSnapshotFromBoardData({
    registry: boardData.registry,
    boardStocks: boardData.boardStocks,
    stockPricesByDay: boardData.stockPricesByDay,
  });

  const latestDate = snapshot.days[snapshot.days.length - 1]?.date ?? "";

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

  const grid = buildEchelonGrid({
    days: snapshot.days,
    limitUpByDay: snapshot.limitUpByDay,
    limitDownByDay: snapshot.limitDownByDay,
    extraQuotesByDay: snapshot.extraQuotesByDay,
    boardStocks: boardData.boardStocks,
    boardRegistry: boardData.registry,
    stockPricesByDay: boardData.stockPricesByDay,
  });

  // 与周期演变页默认视图（最近 1 个月）同口径：只列出该窗口内仍在跟踪的板块成员
  const registryRecords = Object.values(boardData.registry);
  const lifecycles: ThemeLifecycle[] =
    registryRecords.length > 0
      ? registryRecords
          .map((record) => ({
            reason: record.boardKey,
            status: (record.endDate ? "ended" : "active") as "active" | "ended",
            startDate: record.startDate,
            endDate: record.endDate ?? undefined,
          }))
          .sort((a, b) => a.startDate.localeCompare(b.startDate))
      : computeThemeLifecycles(snapshot);

  const visibleDays = filterTradingDays(snapshot.days, DEFAULT_TIME_RANGE_ID);
  const visibleSet = new Set(visibleDays.map((day) => day.date));
  const windowStart = visibleDays[0]?.date ?? "";
  const windowEnd = visibleDays[visibleDays.length - 1]?.date ?? "";
  const trackedThemes = filterActiveThemesForWindow(
    lifecycles,
    windowStart,
    windowEnd
  );
  const visibleRows = grid.rows
    .filter((row) => trackedThemes.has(row.themeName))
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

  const options = buildWatchOptions({
    rows: visibleRows,
    boardMeta: snapshot.boardMeta,
    latestDate,
    stockPricesByDay: boardData.stockPricesByDay,
  });

  return <WatchAssistant options={options} latestDate={latestDate} />;
}
