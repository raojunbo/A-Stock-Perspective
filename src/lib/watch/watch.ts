import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import {
  applyBoardMerges,
  applyCustomBoards,
  buildCustomBoardStockUnion,
  mergeBoardKey,
  mergeCustomBoardStocks,
  remapRecognition,
  type BoardMergeGroup,
  type CustomBoardStockRecord,
  type UserCustomBoard,
} from "@/lib/board-merge";
import { buildTrackedBoardView, sortTrackedBoards } from "@/lib/tracked-boards";
import type {
  BoardMetaSummary,
  BoardStockRecord,
  Recognition,
  StockDailyPrice,
  ThemeStageLabel,
  TrackedBoard,
  TrackedBoardStock,
} from "@/lib/types";

export type WatchBoardBrief = {
  tradeDate: string;
  limitUpCount: number;
  maxBoard: number;
  aliveCount: number;
  sealRate: number;
  stage?: ThemeStageLabel;
};

export type WatchQuote = { price: number; changePct: number };

/** 自动盯盘的一只股票：板块跟踪里某个跟踪板块的成员 */
export type WatchStockOption = {
  thscode: string;
  stockName: string;
  ticker: string;
  /** 在板块跟踪里标记的辨识度（总龙头/板块龙/卡位龙1~3），未标记为 null */
  recognition: Recognition | null;
  /** 是否在板块跟踪里被标为龙头（总龙头/板块龙/卡位龙） */
  isLeader: boolean;
  initialPrice: number | null;
  initialChangePct: number | null;
};

/** 一个跟踪板块及其成员股票，构成盯盘助手里的一组 */
export type WatchBoardGroup = {
  boardKey: string;
  boardLabel: string;
  boardBrief: WatchBoardBrief | null;
  stocks: WatchStockOption[];
};

/** 小窗里的一行：板块（主项·一件事）或板块下的股票（子项·拆分的任务） */
export type WatchRow =
  | { kind: "board"; boardKey: string; alias: string; brief: WatchBoardBrief | null }
  | {
      kind: "stock";
      boardKey: string;
      thscode: string;
      /** 在所属板块内的序号（从 0 开始），决定任务别名 */
      indexInBoard: number;
      /** 是否标为龙头：小窗里用黄色圆圈，其他用白色边线圆圈 */
      isLeader: boolean;
      alias: string;
      initialQuote: WatchQuote | null;
    };

export type WatchSession = {
  origin: string;
  pollIntervalMs: number; // 3000
  rows: WatchRow[];
};

/** 勾选范围：默认全部自动盯盘，只记录被取消勾选的板块与股票 */
export type WatchSelection = {
  /** 被取消勾选的跟踪板块 id */
  boards: string[];
  /** 被取消勾选的股票，key 见 stockSelectionKey */
  stocks: string[];
};

export type WatchStyle = "todo" | "pet";

export type WatchStyleOption = {
  id: WatchStyle;
  label: string;
  description: string;
  /** 当前是否支持该风格 */
  supported: boolean;
};

export const WATCH_STYLE_STORAGE_KEY = "astp-watch-style-v1";

/** 盯盘助手风格：待办清单已支持；宠物养成暂不支持 */
export const WATCH_STYLE_OPTIONS: WatchStyleOption[] = [
  {
    id: "todo",
    label: "待办清单",
    description:
      "伪装成「今日待办」便签小窗，只显示别名和数字，不含股票名称与行情字样",
    supported: true,
  },
  {
    id: "pet",
    label: "宠物养成",
    description: "把盯盘做成宠物养成互动（暂不支持，敬请期待）",
    supported: false,
  },
];

export function isSupportedWatchStyle(value: unknown): value is WatchStyle {
  return value === "todo";
}

export const WATCH_POLL_INTERVAL_MS = 3_000;
/** 限流/失败后的最大退避间隔 */
export const WATCH_BACKOFF_MAX_MS = 60_000;
/** 勾选范围（取消勾选的板块与股票）的本地存储键 */
export const WATCH_SELECTION_STORAGE_KEY = "astp-watch-selection-v1";

export const WATCH_WIDGET_WIDTH = 360;
export const WATCH_WIDGET_MIN_HEIGHT = 132;
export const WATCH_WIDGET_MAX_HEIGHT = 560;

export function stockSelectionKey(boardKey: string, thscode: string): string {
  return `${boardKey}|${thscode}`;
}

/** 校验本地存储读回的勾选范围 */
export function normalizeWatchSelection(value: unknown): WatchSelection {
  const list = (item: unknown): string[] =>
    Array.isArray(item)
      ? item.filter((entry): entry is string => typeof entry === "string")
      : [];
  if (!value || typeof value !== "object") return { boards: [], stocks: [] };
  const raw = value as Record<string, unknown>;
  return { boards: list(raw.boards), stocks: list(raw.stocks) };
}

/** 板块事项的伪装修饰词：把板块名伪装成待办事项 */
const BOARD_TASK_PREFIX = "跟进";
/** 股票任务的伪装修饰词轮换：把股票名伪装成待办任务 */
const STOCK_TASK_SUFFIXES = ["对接", "整理", "确认", "复盘", "跟进"];

/** 主项别名：板块代表一件事，用「跟进 + 板块名」混淆成待办事项，仍能认出板块 */
export function boardAlias(boardName: string): string {
  const name = boardName.trim() || "事项";
  return `${BOARD_TASK_PREFIX}${name}`;
}

/** 子项别名：板块内股票代表拆分的任务，用「股票名 + 任务动词」混淆，仍能认出股票 */
export function stockAlias(stockName: string, index: number): string {
  const name = stockName.trim() || `任务 ${index + 1}`;
  const suffix =
    STOCK_TASK_SUFFIXES[((index % STOCK_TASK_SUFFIXES.length) + STOCK_TASK_SUFFIXES.length) % STOCK_TASK_SUFFIXES.length];
  return `${name}${suffix}`;
}

/** 自定义板块最终股票池：成员跟踪股票并集 + 手动股票（与板块跟踪页同口径） */
function resolveCustomBoardStocks(input: {
  baseBoardStocks: BoardStockRecord[];
  customBoards: UserCustomBoard[];
  manualStocks: CustomBoardStockRecord[];
}): CustomBoardStockRecord[] {
  const { baseBoardStocks, customBoards, manualStocks } = input;
  const list: CustomBoardStockRecord[] = [];
  for (const board of customBoards) {
    const memberStocks = buildCustomBoardStockUnion({
      baseBoardStocks,
      memberBoardKeys: board.memberBoardKeys,
      targetBoardKey: board.boardKey,
    });
    list.push(
      ...mergeCustomBoardStocks({
        memberStocks,
        manualStocks: manualStocks
          .filter((stock) => stock.boardKey === board.boardKey)
          .map((stock) => ({
            thscode: stock.thscode,
            name: stock.name,
            ticker: stock.ticker,
            joinedDate: stock.joinedDate,
          })),
        targetBoardKey: board.boardKey,
      })
    );
  }
  return list;
}

/**
 * 由板块跟踪的用户视角生成盯盘分组：
 * - 临时合并替换成员板块，永久合并（自定义板块）独立附加，与板块跟踪页同一套视图管线；
 * - 已结束跟踪的板块（及成员全部结束的合并组）不再盯；
 * - 板块简况与跟踪页同口径（最新盘后快照现算）。
 */
export function buildWatchGroups(input: {
  trackedBoards: TrackedBoard[];
  trackedStocks: TrackedBoardStock[];
  stockPricesByDay: Record<string, Record<string, StockDailyPrice>>;
  /** 板块跟踪页本地存储的临时合并组 */
  merges?: BoardMergeGroup[];
  /** 板块跟踪页本地存储的自定义板块（永久合并） */
  customBoards?: UserCustomBoard[];
  /** 自定义板块的手动股票 */
  customBoardStocks?: CustomBoardStockRecord[];
  /** 板块跟踪的辨识度标记（`${boardKey}|${thscode}` -> 龙头等），用于小窗区分龙头圆圈 */
  marks?: Record<string, Recognition>;
}): WatchBoardGroup[] {
  const { trackedBoards, trackedStocks, stockPricesByDay } = input;
  const merges = input.merges ?? [];
  const customBoards = input.customBoards ?? [];
  const manualStocks = input.customBoardStocks ?? [];
  const marks = input.marks ?? {};

  const view = buildTrackedBoardView({ trackedBoards, trackedStocks });
  const merged = applyBoardMerges({
    registry: view.registry,
    boardStocks: view.boardStocks,
    merges,
  });
  // 成员的辨识度标记映射到合并后的行：临时合并替换成员；自定义板块（永久合并）与成员共存，两边都显示
  const markAliasByBoardKey = { ...merged.aliasByBoardKey };
  for (const board of customBoards) {
    for (const key of board.memberBoardKeys) {
      if (!(key in markAliasByBoardKey)) markAliasByBoardKey[key] = board.boardKey;
    }
  }
  const viewMarks =
    Object.keys(markAliasByBoardKey).length > 0
      ? remapRecognition(marks, markAliasByBoardKey) ?? {}
      : marks;
  const resolvedCustomStocks = resolveCustomBoardStocks({
    baseBoardStocks: view.boardStocks,
    customBoards,
    manualStocks,
  });
  const custom = applyCustomBoards({
    baseRegistry: view.registry,
    registry: merged.registry,
    boardStocks: merged.boardStocks,
    customBoards,
    customBoardStocks: resolvedCustomStocks,
  });
  const hasMerge = merged.merges.length > 0 || custom.customBoardKeys.length > 0;
  const viewRegistry = hasMerge ? custom.registry : view.registry;
  const viewStocks = hasMerge ? custom.boardStocks : view.boardStocks;

  const snapshot = buildSnapshotFromBoardData({
    registry: viewRegistry,
    boardStocks: viewStocks,
    stockPricesByDay,
  });
  const latestDate = snapshot.days[snapshot.days.length - 1]?.date ?? "";
  const latestPrices = latestDate ? stockPricesByDay[latestDate] : undefined;

  const stocksByBoard = new Map<string, BoardStockRecord[]>();
  for (const stock of viewStocks) {
    const list = stocksByBoard.get(stock.boardKey);
    if (list) list.push(stock);
    else stocksByBoard.set(stock.boardKey, [stock]);
  }

  const makeGroup = (boardKey: string, name: string): WatchBoardGroup => {
    const meta: BoardMetaSummary | undefined = snapshot.boardMeta?.[boardKey];
    const stocks = (stocksByBoard.get(boardKey) ?? [])
      .map((stock) => {
        const price = latestPrices?.[stock.thscode];
        const recognition = viewMarks[`${boardKey}|${stock.thscode}`] ?? null;
        return {
          thscode: stock.thscode,
          stockName: stock.name,
          ticker: stock.ticker || stock.thscode.split(".")[0],
          recognition,
          isLeader: Boolean(recognition),
          initialPrice: price && price.closePrice > 0 ? price.closePrice : null,
          initialChangePct: price ? price.priceChangeRatioPct : null,
        } satisfies WatchStockOption;
      })
      .sort((a, b) => a.stockName.localeCompare(b.stockName, "zh-Hans-CN"));
    return {
      boardKey,
      boardLabel: name,
      boardBrief: meta
        ? {
            tradeDate: latestDate,
            limitUpCount: meta.latestCount,
            maxBoard: meta.latestMaxBoard,
            aliveCount: meta.latestAliveCount,
            sealRate: meta.latestSealRate,
          }
        : null,
      stocks,
    };
  };

  const groups: WatchBoardGroup[] = [];
  // 临时合并：成员板块被合并组替换，合并组排在第一个成员出现的位置
  const addedMergeKeys = new Set<string>();
  for (const board of sortTrackedBoards(trackedBoards)) {
    const alias = merged.aliasByBoardKey[board.id];
    if (alias) {
      const mergeGroup = merged.merges.find(
        (item) => mergeBoardKey(item.groupKey) === alias
      );
      const record = viewRegistry[alias];
      if (!mergeGroup || !record || record.endDate) continue;
      if (addedMergeKeys.has(mergeGroup.groupKey)) continue;
      addedMergeKeys.add(mergeGroup.groupKey);
      groups.push(makeGroup(alias, mergeGroup.name.trim() || record.name));
      continue;
    }
    if (board.status === "ended") continue;
    groups.push(makeGroup(board.id, board.name));
  }
  // 永久合并（自定义板块）：独立附加，与成员板块共存
  for (const board of customBoards) {
    if (!custom.customBoardKeys.includes(board.boardKey)) continue;
    const record = viewRegistry[board.boardKey];
    if (!record || record.endDate) continue;
    groups.push(
      makeGroup(board.boardKey, board.name.trim() || record?.name || board.boardKey)
    );
  }
  return groups;
}

/**
 * 由分组与勾选范围生成小窗行：
 * - 板块代表一件事，先列主项行（「跟进 + 板块名」，伪装成待办事项）；
 * - 其下逐行列已勾选股票，代表这件事拆分的任务（「股票名 + 任务动词」）。
 */
export function buildWatchRows(input: {
  groups: WatchBoardGroup[];
  selection: WatchSelection;
}): WatchRow[] {
  const excludedBoards = new Set(input.selection.boards);
  const excludedStocks = new Set(input.selection.stocks);
  const rows: WatchRow[] = [];
  for (const group of input.groups) {
    if (excludedBoards.has(group.boardKey)) continue;
    rows.push({
      kind: "board",
      boardKey: group.boardKey,
      alias: boardAlias(group.boardLabel),
      brief: group.boardBrief,
    });
    let stockIndex = 0;
    for (const stock of group.stocks) {
      if (excludedStocks.has(stockSelectionKey(group.boardKey, stock.thscode))) {
        continue;
      }
      rows.push({
        kind: "stock",
        boardKey: group.boardKey,
        thscode: stock.thscode,
        indexInBoard: stockIndex,
        isLeader: stock.isLeader,
        alias: stockAlias(stock.stockName, stockIndex),
        initialQuote:
          stock.initialPrice !== null && stock.initialChangePct !== null
            ? { price: stock.initialPrice, changePct: stock.initialChangePct }
            : null,
      });
      stockIndex += 1;
    }
  }
  return rows;
}

/** 小窗内容区（不含窗口边框/标题栏）所需高度：顶栏/标题/页脚/内边距固定，板块行 19px、股票行 17px，行间距 1px */
export function watchWidgetHeight(rows: WatchRow[]): number {
  const stockCount = rows.filter((row) => row.kind === "stock").length;
  const boardCount = rows.length - stockCount;
  const rowsHeight =
    boardCount * 19 +
    stockCount * 17 +
    Math.max(0, rows.length - 1) * 1;
  // 上下内边距 18 + 边框 2 + 工具栏 30 + 日期 12 + 标题 26 + 页脚 12 + 四处间距 16
  const height = 116 + rowsHeight;
  return Math.min(
    WATCH_WIDGET_MAX_HEIGHT,
    Math.max(WATCH_WIDGET_MIN_HEIGHT, height)
  );
}

/** 周期阶段 -> 便签里的中性说法 */
const DISGUISED_STAGE: Record<ThemeStageLabel, string> = {
  启动: "起步",
  发酵: "推进",
  高潮: "冲刺",
  分歧: "调整",
  退潮: "回落",
  冰点: "暂停",
};
export function disguiseStage(stage?: ThemeStageLabel): string | null {
  return stage ? DISGUISED_STAGE[stage] ?? null : null;
}

/** 涨跌幅格式（备忘录伪装不带百分号）：正数带 +，保留两位小数，例如 +3.21 / -1.05 / 0.00 */
export function formatSignedChange(pct: number): string {
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}`;
}

const SH_OFFSET_MS = 8 * 3600_000;

/** 返回北京时间（UTC+8，无夏令时）的星期（0=周日…6=周六）与当天分钟数 */
function shanghaiClock(now: Date): { weekday: number; minutes: number } {
  const t = new Date(now.getTime() + SH_OFFSET_MS);
  return {
    weekday: t.getUTCDay(),
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

/** 是否 A 股交易时段：周一至周五 [09:15, 11:30) 与 [13:00, 15:00)，按北京时间 */
export function isWatchTradingTime(now: Date): boolean {
  const { weekday, minutes } = shanghaiClock(now);
  if (weekday === 0 || weekday === 6) return false;
  return (
    (minutes >= 9 * 60 + 15 && minutes < 11 * 60 + 30) ||
    (minutes >= 13 * 60 && minutes < 15 * 60)
  );
}

/**
 * 距离下一个交易时段开始（北京时间 9:15 或 13:00）的毫秒数；
 * 若当前就在交易时段内返回 0。用于非交易时段安排下一次请求，避免空轮询。
 */
export function msUntilNextWatchTrading(now: Date): number {
  if (isWatchTradingTime(now)) return 0;
  const SH = SH_OFFSET_MS;
  const shNow = new Date(now.getTime() + SH);
  let best = Infinity;
  for (let offset = 0; offset <= 7; offset += 1) {
    const dayStartUtc = Date.UTC(
      shNow.getUTCFullYear(),
      shNow.getUTCMonth(),
      shNow.getUTCDate() + offset
    );
    const weekday = new Date(dayStartUtc).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    for (const minutes of [9 * 60 + 15, 13 * 60]) {
      const startUtc = dayStartUtc + minutes * 60_000 - SH;
      if (startUtc > now.getTime()) best = Math.min(best, startUtc);
    }
  }
  return Number.isFinite(best) ? Math.max(0, best - now.getTime()) : 60_000;
}

/**
 * 距离下一个交易日开盘（北京时间周一至周五 9:15）的毫秒数，严格晚于当前时间；
 * 今日额度用尽后用它把下一次请求安排到次日开盘。
 */
export function msUntilNextWatchTradingDayStart(now: Date): number {
  const shNow = new Date(now.getTime() + SH_OFFSET_MS);
  for (let offset = 0; offset <= 7; offset += 1) {
    const dayStartUtc = Date.UTC(
      shNow.getUTCFullYear(),
      shNow.getUTCMonth(),
      shNow.getUTCDate() + offset
    );
    const weekday = new Date(dayStartUtc).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const startUtc = dayStartUtc + (9 * 60 + 15) * 60_000 - SH_OFFSET_MS;
    if (startUtc > now.getTime()) return startUtc - now.getTime();
  }
  return 60_000;
}
