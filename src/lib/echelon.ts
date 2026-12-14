import type {
  CellDisplay,
  EchelonGridData,
  GridRow,
  LimitDownPoolItem,
  LimitUpPoolItem,
  TradingDay,
} from "./types";

const REASON_UNKNOWN = "未分类";

function parseTime(t: string): number {
  if (t === "—" || !t) return 9999;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function isLimitUpPct(pct: number, thscode: string): boolean {
  if (pct >= 19.5 && (thscode.startsWith("30") || thscode.startsWith("68")))
    return true;
  if (pct >= 9.85) return true;
  return false;
}

function isLimitDownPct(pct: number, thscode: string): boolean {
  if (pct <= -19.5 && (thscode.startsWith("30") || thscode.startsWith("68")))
    return true;
  if (pct <= -9.85) return true;
  return false;
}

type DaySnapshot = {
  limitUp: LimitUpPoolItem[];
  limitDown: LimitDownPoolItem[];
  extra: { thscode: string; name: string; price_change_ratio_pct: number }[];
};

function buildDayCells(snapshot: DaySnapshot): Map<string, CellDisplay> {
  const limitUpSet = new Set(snapshot.limitUp.map((x) => x.thscode));

  const map = new Map<string, CellDisplay>();

  for (const item of snapshot.limitUp) {
    const fromPool = limitUpSet.has(item.thscode);
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      continueDayText: item.continue_day_text,
      limitUpTime: item.limit_up_time,
      changePct: item.price_change_ratio_pct,
      isLimitUp:
        fromPool &&
        item.limit_up_time !== "—" &&
        isLimitUpPct(item.price_change_ratio_pct, item.thscode),
      isLimitDown: false,
    });
  }

  for (const item of snapshot.limitDown) {
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      continueDayText: "跌停",
      limitUpTime: "—",
      changePct: item.price_change_ratio_pct,
      isLimitUp: false,
      isLimitDown: true,
    });
  }

  for (const item of snapshot.extra) {
    if (map.has(item.thscode)) continue;
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      continueDayText: "",
      limitUpTime: "—",
      changePct: item.price_change_ratio_pct,
      isLimitUp: false,
      isLimitDown: isLimitDownPct(item.price_change_ratio_pct, item.thscode),
    });
  }

  return map;
}

/** 单日：按 limit_up_reason 分组，组内 limit_up_time 升序，组间按组内最早涨停时间升序 */
export function groupLimitUpByReason(
  items: LimitUpPoolItem[]
): { reason: string; stocks: LimitUpPoolItem[] }[] {
  const groups = new Map<string, LimitUpPoolItem[]>();
  for (const item of items) {
    const key = (item.limit_up_reason?.trim() || REASON_UNKNOWN).trim();
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  const result: { reason: string; stocks: LimitUpPoolItem[] }[] = [];
  for (const [reason, stocks] of groups) {
    stocks.sort(
      (a, b) => parseTime(a.limit_up_time) - parseTime(b.limit_up_time)
    );
    result.push({ reason, stocks });
  }

  result.sort((a, b) => {
    const ta = parseTime(a.stocks[0]?.limit_up_time ?? "99:99");
    const tb = parseTime(b.stocks[0]?.limit_up_time ?? "99:99");
    return ta - tb;
  });

  return result;
}

type BuildInput = {
  days: TradingDay[];
  limitUpByDay: Record<string, LimitUpPoolItem[]>;
  limitDownByDay: Record<string, LimitDownPoolItem[]>;
  extraQuotesByDay: Record<
    string,
    { thscode: string; name: string; price_change_ratio_pct: number }[]
  >;
};

/**
 * 跨日矩阵：每个 theme+trackIndex 一行，列按日期填充。
 * 行键 theme|index 在多日出现时合并为同一行。
 */
export function buildEchelonGrid(input: BuildInput): EchelonGridData {
  const { days, limitUpByDay, limitDownByDay, extraQuotesByDay } = input;
  const rowMap = new Map<string, GridRow>();

  for (const day of days) {
    const snapshot: DaySnapshot = {
      limitUp: limitUpByDay[day.date] ?? [],
      limitDown: limitDownByDay[day.date] ?? [],
      extra: extraQuotesByDay[day.date] ?? [],
    };
    const cellByCode = buildDayCells(snapshot);
    const groups = groupLimitUpByReason(snapshot.limitUp);

    for (const { reason, stocks } of groups) {
      stocks.forEach((stock, trackIndex) => {
        const rowId = `${reason}|${trackIndex}`;
        let row = rowMap.get(rowId);
        if (!row) {
          row = {
            id: rowId,
            themeName: reason,
            trackIndex,
            cells: {},
          };
          rowMap.set(rowId, row);
        }
        const cell = cellByCode.get(stock.thscode);
        if (cell) row.cells[day.date] = cell;
      });
    }

    // 追加仅有涨跌幅、不在涨停分组里的票（演示绿/红）
    for (const extra of snapshot.extra) {
      const inGroup = groups.some((g) =>
        g.stocks.some((s) => s.thscode === extra.thscode)
      );
      if (inGroup) continue;
      const rowId = `${REASON_UNKNOWN}|extra|${extra.thscode}`;
      let row = rowMap.get(rowId);
      if (!row) {
        row = {
          id: rowId,
          themeName: REASON_UNKNOWN,
          trackIndex: 99,
          cells: {},
        };
        rowMap.set(rowId, row);
      }
      const cell = cellByCode.get(extra.thscode);
      if (cell) row.cells[day.date] = cell;
    }

    // 涨停池里有但当日断板（limit_up_time —）的，仍归在原 reason 下
    for (const item of snapshot.limitUp) {
      if (item.limit_up_time !== "—") continue;
      const reason = item.limit_up_reason?.trim() || REASON_UNKNOWN;
      const rowId = `${reason}|broken|${item.thscode}`;
      let row = rowMap.get(rowId);
      if (!row) {
        row = {
          id: rowId,
          themeName: reason,
          trackIndex: 50,
          cells: {},
        };
        rowMap.set(rowId, row);
      }
      const cell = cellByCode.get(item.thscode);
      if (cell) row.cells[day.date] = cell;
    }
  }

  const rows = [...rowMap.values()].sort((a, b) => {
    if (a.themeName !== b.themeName)
      return a.themeName.localeCompare(b.themeName, "zh");
    return a.trackIndex - b.trackIndex;
  });

  return { days, rows };
}

export type CellColorClass = {
  bg: string;
  ring?: string;
};

export function cellColorClass(cell: CellDisplay): CellColorClass {
  if (cell.isLimitUp) {
    return { bg: "bg-red-950/70", ring: "ring-1 ring-red-500/60" };
  }
  if (cell.isLimitDown) {
    return { bg: "bg-emerald-950/80", ring: "ring-1 ring-emerald-600/50" };
  }
  if (cell.changePct > 0) {
    return { bg: "bg-red-500/20" };
  }
  if (cell.changePct < 0) {
    return { bg: "bg-emerald-500/20" };
  }
  return { bg: "bg-white/[0.03]" };
}