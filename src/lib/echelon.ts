import {
  formatLimitUpSubline,
  formatNonLimitUpSubline,
  inferLimitUpBoardStyle,
  isActiveLimitUpItem,
  isLimitDownPct,
  isLimitUpPct,
  type LimitUpStyleContext,
} from "./limit-up-style";
import type {
  BoardRegistry,
  BoardStockRecord,
  CellDisplay,
  EchelonGridData,
  GridRow,
  LimitDownPoolItem,
  LimitUpPoolItem,
  StockDailyPrice,
  TradingDay,
} from "./types";

const REASON_UNKNOWN = "未分类";

function parseTime(t: string): number {
  if (t === "—" || !t) return 9999;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function normalizeReason(r: string | null | undefined): string {
  return (r?.trim() || REASON_UNKNOWN).trim();
}

function isLimitDownQuote(price: StockDailyPrice, name: string): boolean {
  const isSt = /ST/i.test(name);
  return isLimitDownPct(price.priceChangeRatioPct, price.thscode, isSt);
}

/** 题材内梯队排序：连板高度 → 封单 → 涨停先后 */
export function compareEchelonRank(
  a: LimitUpPoolItem,
  b: LimitUpPoolItem
): number {
  if (b.continue_day_cnt !== a.continue_day_cnt) {
    return b.continue_day_cnt - a.continue_day_cnt;
  }
  if (b.seal_money !== a.seal_money) return b.seal_money - a.seal_money;
  return parseTime(a.limit_up_time) - parseTime(b.limit_up_time);
}

function sortByEchelon(stocks: LimitUpPoolItem[]): LimitUpPoolItem[] {
  return [...stocks].sort(compareEchelonRank);
}

type DaySnapshot = {
  limitUp: LimitUpPoolItem[];
  limitDown: LimitDownPoolItem[];
  extra: { thscode: string; name: string; price_change_ratio_pct: number }[];
};

function buildDayCells(
  snapshot: DaySnapshot,
  styleCtxFor: (thscode: string) => LimitUpStyleContext
): Map<string, CellDisplay> {
  const map = new Map<string, CellDisplay>();

  for (const item of snapshot.limitUp) {
    const active = isActiveLimitUpItem(item);
    const isLimitUp =
      active && isLimitUpPct(item.price_change_ratio_pct, item.thscode, item.is_st);
    let subline = "";
    let limitUpBoardStyle: CellDisplay["limitUpBoardStyle"];
    if (isLimitUp) {
      limitUpBoardStyle = inferLimitUpBoardStyle(item, styleCtxFor(item.thscode));
      subline = formatLimitUpSubline(item, limitUpBoardStyle);
    } else if (!active) {
      subline = formatNonLimitUpSubline(
        item.price_change_ratio_pct,
        isLimitDownPct(item.price_change_ratio_pct, item.thscode, item.is_st)
      );
    }
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      subline,
      changePct: item.price_change_ratio_pct,
      isLimitUp,
      isLimitDown: false,
      limitUpBoardStyle,
    });
  }

  for (const item of snapshot.limitDown) {
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      subline: formatNonLimitUpSubline(item.price_change_ratio_pct, true),
      changePct: item.price_change_ratio_pct,
      isLimitUp: false,
      isLimitDown: true,
    });
  }

  for (const item of snapshot.extra) {
    if (map.has(item.thscode)) continue;
    const isLimitDown = isLimitDownPct(item.price_change_ratio_pct, item.thscode);
    map.set(item.thscode, {
      thscode: item.thscode,
      name: item.name,
      subline: formatNonLimitUpSubline(item.price_change_ratio_pct, isLimitDown),
      changePct: item.price_change_ratio_pct,
      isLimitUp: false,
      isLimitDown,
    });
  }

  return map;
}

/** 单日：按 limit_up_reason 分组，组内涨停时间升序（展示顺序用） */
export function groupLimitUpByReason(
  items: LimitUpPoolItem[]
): { reason: string; stocks: LimitUpPoolItem[] }[] {
  const groups = new Map<string, LimitUpPoolItem[]>();
  for (const item of items) {
    const key = normalizeReason(item.limit_up_reason);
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
  /** 板块跟踪股票池（Supabase board_stocks）；有值时按入池后持续跟踪渲染 */
  boardStocks?: BoardStockRecord[];
  /** 板块实例（Supabase board_registry）：提供实例结束日期 */
  boardRegistry?: BoardRegistry;
  /** 每日行情（Supabase stock_daily_prices）：非涨停日单元格与跌停判断 */
  stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>;
};

/**
 * 板块库跟踪路径：行来自 board_stocks（入池后从 joined_date 到实例结束持续成行），
 * 当日涨停 → 涨停单元格；否则用 stock_daily_prices 行情渲染普通涨跌/跌停单元格。
 */
function buildTrackedGrid(input: BuildInput): EchelonGridData {
  const {
    days,
    limitUpByDay,
    boardStocks = [],
    boardRegistry,
    stockPricesByDay = {},
  } = input;
  const latestDate = days[days.length - 1]?.date ?? "";

  const stocksByBoard = new Map<string, BoardStockRecord[]>();
  for (const stock of boardStocks) {
    const list = stocksByBoard.get(stock.boardKey) ?? [];
    list.push(stock);
    stocksByBoard.set(stock.boardKey, list);
  }

  const rowMap = new Map<string, GridRow>();
  const rowsByBoard = new Map<string, GridRow[]>();
  const joinedByRow = new Map<string, string>();
  for (const [boardKey, stocks] of stocksByBoard) {
    const sorted = [...stocks].sort((a, b) => {
      if (a.joinedDate !== b.joinedDate) return a.joinedDate.localeCompare(b.joinedDate);
      const la = limitUpByDay[a.joinedDate]?.find(
        (item) => normalizeReason(item.limit_up_reason) === boardKey && item.thscode === a.thscode
      );
      const lb = limitUpByDay[b.joinedDate]?.find(
        (item) => normalizeReason(item.limit_up_reason) === boardKey && item.thscode === b.thscode
      );
      if (la && lb) return compareEchelonRank(la, lb);
      if (la) return -1;
      if (lb) return 1;
      return a.name.localeCompare(b.name, "zh-Hans-CN");
    });
    const rows: GridRow[] = [];
    sorted.forEach((stock, index) => {
      const id = `${boardKey}|${stock.thscode}`;
      const row: GridRow = {
        id,
        themeName: boardKey,
        thscode: stock.thscode,
        displayName: stock.name,
        trackIndex: index,
        cells: {},
      };
      rowMap.set(id, row);
      rows.push(row);
      joinedByRow.set(id, stock.joinedDate);
    });
    rowsByBoard.set(boardKey, rows);
  }

  const endByBoard = new Map<string, string>();
  for (const boardKey of stocksByBoard.keys()) {
    const record = boardRegistry?.[boardKey];
    endByBoard.set(boardKey, record?.endDate ?? latestDate);
  }

  let brokeBoardYesterday = new Set<string>();
  let limitUpCodesYesterday = new Set<string>();
  /** 每行最近一次涨停的信息（默认排序用：最新涨停在最上面，同日按涨停时间先后） */
  const latestLimitUpByRow = new Map<
    string,
    { date: string; time: string; continueDayCnt: number }
  >();

  for (const day of days) {
    const snapshot: DaySnapshot = {
      limitUp: limitUpByDay[day.date] ?? [],
      limitDown: [],
      extra: [],
    };
    const styleCtxFor = (thscode: string): LimitUpStyleContext => ({
      brokeBoardYesterday: brokeBoardYesterday.has(thscode),
    });
    const limitUpCellByCode = buildDayCells(snapshot, styleCtxFor);
    const quotes = stockPricesByDay[day.date] ?? {};

    const limitUpByBoardCode = new Map<string, Map<string, LimitUpPoolItem>>();
    for (const item of snapshot.limitUp) {
      const boardKey = normalizeReason(item.limit_up_reason);
      let map = limitUpByBoardCode.get(boardKey);
      if (!map) {
        map = new Map();
        limitUpByBoardCode.set(boardKey, map);
      }
      map.set(item.thscode, item);
    }

    for (const [boardKey, rows] of rowsByBoard) {
      const boardEnd = endByBoard.get(boardKey) ?? latestDate;
      for (const row of rows) {
        const joinedDate = joinedByRow.get(row.id) ?? latestDate;
        if (day.date < joinedDate || day.date > boardEnd) continue;
        const luItem = limitUpByBoardCode.get(boardKey)?.get(row.thscode);
        if (luItem) {
          const cell = limitUpCellByCode.get(row.thscode);
          if (cell) {
            row.cells[day.date] = cell;
            latestLimitUpByRow.set(row.id, {
              date: day.date,
              time: luItem.limit_up_time,
              continueDayCnt: luItem.continue_day_cnt,
            });
            continue;
          }
        }
        const quote = quotes[row.thscode];
        if (quote && quote.closePrice > 0) {
          const isLimitDown = isLimitDownQuote(quote, row.displayName);
          row.cells[day.date] = {
            thscode: row.thscode,
            name: row.displayName,
            subline: formatNonLimitUpSubline(quote.priceChangeRatioPct, isLimitDown),
            changePct: quote.priceChangeRatioPct,
            isLimitUp: false,
            isLimitDown,
            closePrice: quote.closePrice,
          };
        }
      }
    }

    const todayLimitUp = new Set(
      snapshot.limitUp
        .filter((item) => isActiveLimitUpItem(item))
        .map((item) => item.thscode)
    );
    const nextBroke = new Set<string>();
    for (const [code, quote] of Object.entries(quotes)) {
      if (quote.priceChangeRatioPct < 0 && !todayLimitUp.has(code)) nextBroke.add(code);
    }
    for (const item of snapshot.limitUp) {
      if (!isActiveLimitUpItem(item)) nextBroke.add(item.thscode);
    }
    for (const code of limitUpCodesYesterday) {
      if (!todayLimitUp.has(code)) nextBroke.add(code);
    }
    brokeBoardYesterday = nextBroke;
    limitUpCodesYesterday = todayLimitUp;
  }

  // 板块内默认顺序：最近涨停的排在最上面；同日按涨停时间早的在前，再按连板高度、入池先后
  // （用户手动拖拽保存过顺序时由前端 orderRowsByUser 覆盖）
  for (const boardRows of rowsByBoard.values()) {
    const fallbackOrder = new Map(boardRows.map((row, index) => [row.id, index]));
    boardRows.sort((a, b) => {
      const latestA = latestLimitUpByRow.get(a.id);
      const latestB = latestLimitUpByRow.get(b.id);
      if (latestA && latestB) {
        if (latestA.date !== latestB.date) return latestB.date.localeCompare(latestA.date);
        const timeDiff = parseTime(latestA.time) - parseTime(latestB.time);
        if (timeDiff !== 0) return timeDiff;
        if (latestA.continueDayCnt !== latestB.continueDayCnt) {
          return latestB.continueDayCnt - latestA.continueDayCnt;
        }
      } else if (latestA || latestB) {
        return latestA ? -1 : 1;
      }
      return (fallbackOrder.get(a.id) ?? 0) - (fallbackOrder.get(b.id) ?? 0);
    });
    boardRows.forEach((row, index) => {
      row.trackIndex = index;
    });
  }

  const rows = [...rowMap.values()].sort((a, b) => {
    if (a.themeName !== b.themeName) return a.themeName.localeCompare(b.themeName, "zh");
    if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
    return a.thscode.localeCompare(b.thscode);
  });
  return { days, rows };
}

function collectBrokeBoardCodes(snapshot: DaySnapshot): Set<string> {
  const broke = new Set<string>();
  for (const item of snapshot.extra) {
    if (item.price_change_ratio_pct < 0) broke.add(item.thscode);
  }
  for (const item of snapshot.limitUp) {
    if (!isActiveLimitUpItem(item)) broke.add(item.thscode);
  }
  return broke;
}

function maxTrackIndexInTheme(
  rowMap: Map<string, GridRow>,
  themeName: string
): number {
  let max = -1;
  for (const row of rowMap.values()) {
    if (row.themeName === themeName && row.trackIndex > max) {
      max = row.trackIndex;
    }
  }
  return max;
}

/**
 * 跨日矩阵：每行 = 题材内的一只票，列 = 交易日。
 * 同一行在不同日期填充该票当日的涨跌/涨停形态（梯队跟踪）。
 */
export function buildEchelonGrid(input: BuildInput): EchelonGridData {
  if (input.boardStocks && input.boardStocks.length > 0) {
    return buildTrackedGrid(input);
  }
  const { days, limitUpByDay, limitDownByDay, extraQuotesByDay } = input;
  const rowMap = new Map<string, GridRow>();
  // 多板块归属：同一只股票可同时属于多个板块（官方成分多归属）
  const stockToReasons = new Map<string, Set<string>>();

  let brokeBoardYesterday = new Set<string>();
  let limitUpCodesYesterday = new Set<string>();

  const getOrCreateRow = (
    themeName: string,
    thscode: string,
    displayName: string,
    sortIndex: number
  ): GridRow => {
    const id = `${themeName}|${thscode}`;
    let row = rowMap.get(id);
    if (!row) {
      row = {
        id,
        themeName,
        thscode,
        displayName,
        trackIndex: sortIndex,
        cells: {},
      };
      rowMap.set(id, row);
    } else if (displayName) {
      row.displayName = displayName;
    }
    return row;
  };

  const fillCell = (row: GridRow, date: string, cell: CellDisplay | undefined) => {
    if (cell) row.cells[date] = cell;
  };

  for (const day of days) {
    const snapshot: DaySnapshot = {
      limitUp: limitUpByDay[day.date] ?? [],
      limitDown: limitDownByDay[day.date] ?? [],
      extra: extraQuotesByDay[day.date] ?? [],
    };
    const styleCtxFor = (thscode: string): LimitUpStyleContext => ({
      brokeBoardYesterday: brokeBoardYesterday.has(thscode),
    });
    const cellByCode = buildDayCells(snapshot, styleCtxFor);

    // 当日涨停股的板块记忆（替换式更新；当日未涨停的股票保留上一日集合）
    const reasonsByCode = new Map<string, Set<string>>();
    for (const item of snapshot.limitUp) {
      let reasons = reasonsByCode.get(item.thscode);
      if (!reasons) {
        reasons = new Set();
        reasonsByCode.set(item.thscode, reasons);
      }
      reasons.add(normalizeReason(item.limit_up_reason));
    }
    for (const [code, reasons] of reasonsByCode) {
      stockToReasons.set(code, reasons);
    }

    const themesToday = new Set<string>();
    for (const item of snapshot.limitUp) {
      themesToday.add(normalizeReason(item.limit_up_reason));
    }
    for (const ex of snapshot.extra) {
      for (const reason of stockToReasons.get(ex.thscode) ?? []) {
        themesToday.add(reason);
      }
    }

    for (const reason of themesToday) {
      const themePool = snapshot.limitUp.filter(
        (i) => normalizeReason(i.limit_up_reason) === reason
      );
      const activeSorted = sortByEchelon(
        themePool.filter((i) => isActiveLimitUpItem(i))
      );
      const rankByCode = new Map(
        activeSorted.map((s, i) => [s.thscode, i] as const)
      );
      const fallbackRankStart = maxTrackIndexInTheme(rowMap, reason) + 1;
      let fallback = fallbackRankStart;

      for (const item of themePool) {
        const existing = rowMap.get(`${reason}|${item.thscode}`);
        const rank =
          existing?.trackIndex ??
          rankByCode.get(item.thscode) ??
          fallback++;
        const row = getOrCreateRow(reason, item.thscode, item.name, rank);
        fillCell(row, day.date, cellByCode.get(item.thscode));
      }

      for (const ex of snapshot.extra) {
        if (!stockToReasons.get(ex.thscode)?.has(reason)) continue;
        const existing = rowMap.get(`${reason}|${ex.thscode}`);
        const rank = existing?.trackIndex ?? fallback++;
        const row = getOrCreateRow(reason, ex.thscode, ex.name, rank);
        fillCell(row, day.date, cellByCode.get(ex.thscode));
      }
    }

    // 无题材记忆的浮动报价
    for (const ex of snapshot.extra) {
      if (stockToReasons.has(ex.thscode)) continue;
      const row = getOrCreateRow(
        REASON_UNKNOWN,
        ex.thscode,
        ex.name,
        maxTrackIndexInTheme(rowMap, REASON_UNKNOWN) + 1
      );
      fillCell(row, day.date, cellByCode.get(ex.thscode));
    }

    const todayLimitUp = new Set(
      snapshot.limitUp
        .filter((i) => isActiveLimitUpItem(i))
        .map((i) => i.thscode)
    );
    const todayBroke = collectBrokeBoardCodes(snapshot);
    const nextBroke = new Set<string>(todayBroke);
    for (const code of limitUpCodesYesterday) {
      if (!todayLimitUp.has(code)) nextBroke.add(code);
    }
    brokeBoardYesterday = nextBroke;
    limitUpCodesYesterday = todayLimitUp;
  }

  const rows = [...rowMap.values()].sort((a, b) => {
    if (a.themeName !== b.themeName)
      return a.themeName.localeCompare(b.themeName, "zh");
    if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
    return a.thscode.localeCompare(b.thscode);
  });

  return { days, rows };
}

export type CellColorClass = {
  bg: string;
  ring?: string;
  /** 单元格主文字颜色（深色底用浅色字） */
  fg?: string;
  /** 副文字颜色 */
  subFg?: string;
};

/** 涨幅/跌幅五档：由浅到深（浅色主题实色，深色主题同色叠加），基准色 #9C0C0C / #0C9C4E；涨停/跌停并入最深档 */
const UP_TIER_STYLES: CellColorClass[] = [
  { bg: "bg-[#EFD8D8] dark:bg-[#9C0C0C]/20" },
  { bg: "bg-[#DDACAC] dark:bg-[#9C0C0C]/32" },
  { bg: "bg-[#CC8181] dark:bg-[#9C0C0C]/46" },
  {
    bg: "bg-[#B85050] dark:bg-[#9C0C0C]/60",
    fg: "text-white",
    subFg: "text-red-50",
  },
  {
    bg: "bg-[#A62424] dark:bg-[#9C0C0C]/78",
    fg: "text-white",
    subFg: "text-red-50",
  },
];

const DOWN_TIER_STYLES: CellColorClass[] = [
  { bg: "bg-[#D8EFE3] dark:bg-[#0C9C4E]/20" },
  { bg: "bg-[#ACDDC3] dark:bg-[#0C9C4E]/32" },
  { bg: "bg-[#81CCA3] dark:bg-[#0C9C4E]/46" },
  {
    bg: "bg-[#50B880] dark:bg-[#0C9C4E]/60",
    subFg: "text-zinc-900 dark:text-inkMuted",
  },
  {
    bg: "bg-[#24A660] dark:bg-[#0C9C4E]/78",
    fg: "text-zinc-900 dark:text-white",
    subFg: "text-zinc-900/80 dark:text-emerald-50",
  },
];

/** 涨跌停幅度：创业板/科创板 20%，其余 10% */
function limitMagnitude(thscode: string): number {
  return thscode.startsWith("30") || thscode.startsWith("68") ? 20 : 10;
}

/** 按涨跌幅占涨跌停幅度的比例分 5 档（四舍五入；1 = 最浅，5 = 最深） */
function changeTier(changePct: number, thscode: string): number {
  const limit = limitMagnitude(thscode);
  const ratio = Math.min(1, Math.abs(changePct) / limit);
  return Math.min(5, Math.max(1, Math.round(ratio * 5)));
}

export function cellColorClass(cell: CellDisplay): CellColorClass {
  if (cell.isLimitUp) {
    return UP_TIER_STYLES[UP_TIER_STYLES.length - 1];
  }
  if (cell.isLimitDown) {
    return DOWN_TIER_STYLES[DOWN_TIER_STYLES.length - 1];
  }
  if (cell.changePct > 0) {
    return UP_TIER_STYLES[changeTier(cell.changePct, cell.thscode) - 1];
  }
  if (cell.changePct < 0) {
    return DOWN_TIER_STYLES[changeTier(cell.changePct, cell.thscode) - 1];
  }
  return { bg: "bg-ink/[0.03]" };
}