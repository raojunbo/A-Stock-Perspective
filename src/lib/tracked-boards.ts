import type {
  BoardRecord,
  BoardRegistry,
  BoardStockRecord,
  TrackedBoard,
  TrackedBoardEndReason,
  TrackedBoardStock,
} from "@/lib/types";

/** 跟踪板块连续多少个交易日无新增自动股票后自动停止跟踪 */
export const TRACKED_INACTIVE_END_TRADING_DAYS = 10;

/**
 * 我的跟踪（纯函数 + 本地降级存储）：
 * - 跟踪板块是独立用户实体，boardKey 直接使用 UUID；
 * - 网格股票池直接来自 user_tracked_board_stocks 的 active 行；
 * - 原板块是否结束看 source_end_date 快照，用户是否结束看 status / ended_at。
 */

export type StockOption = {
  thscode: string;
  name: string;
  ticker: string;
  joinedDate: string;
};

export type TrackedBoardView = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  activeStocksByBoard: Record<string, TrackedBoardStock[]>;
  removedStocksByBoard: Record<string, TrackedBoardStock[]>;
  /** 没有生效股票的跟踪板块 id */
  emptyBoardKeys: string[];
};

export type TrackedBoardRowInfo = {
  sourceBoardKey: string;
  sourceName: string;
  sourceStartDate: string;
  sourceGroupedDate: string;
  sourceEndDate: string | null;
  status: "active" | "ended";
  endedAt: string | null;
  endReason: TrackedBoardEndReason | null;
  pinnedAt: string | null;
  createdAt: string;
  autoCount: number;
  manualCount: number;
  removedCount: number;
};

const SH_OFFSET_MS = 8 * 3600_000;

/** 时间戳按 Asia/Shanghai 转 YYYY-MM-DD */
export function shanghaiDateOf(value: string | number | Date): string {
  const ms =
    typeof value === "number"
      ? value
      : value instanceof Date
        ? value.getTime()
        : Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + SH_OFFSET_MS).toISOString().slice(0, 10);
}

function recordEndDate(board: TrackedBoard): string | null {
  if (board.status !== "ended" || !board.endedAt) return null;
  return shanghaiDateOf(board.endedAt) || null;
}

/** 生成跟踪板块视图：合成 registry + active 股票池 + 弹窗所需列表 */
export function buildTrackedBoardView(input: {
  trackedBoards: TrackedBoard[];
  trackedStocks: TrackedBoardStock[];
}): TrackedBoardView {
  const { trackedBoards, trackedStocks } = input;
  const registry: BoardRegistry = {};
  const activeStocksByBoard: Record<string, TrackedBoardStock[]> = {};
  const removedStocksByBoard: Record<string, TrackedBoardStock[]> = {};
  const boardStocks: BoardStockRecord[] = [];

  for (const board of trackedBoards) {
    const record: BoardRecord = {
      boardKey: board.id,
      name: board.name,
      startDate: board.sourceStartDate,
      endDate: recordEndDate(board),
      groupedDates: [board.sourceGroupedDate || board.sourceStartDate],
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
    };
    registry[board.id] = record;
    activeStocksByBoard[board.id] = [];
    removedStocksByBoard[board.id] = [];
  }

  for (const stock of trackedStocks) {
    if (!registry[stock.trackedBoardId]) continue;
    if (stock.status === "active") {
      activeStocksByBoard[stock.trackedBoardId].push(stock);
      boardStocks.push({
        boardKey: stock.trackedBoardId,
        thscode: stock.thscode,
        name: stock.name,
        ticker: stock.ticker,
        joinedDate: stock.joinedDate,
      });
    } else {
      removedStocksByBoard[stock.trackedBoardId].push(stock);
    }
  }

  const emptyBoardKeys = trackedBoards
    .filter((board) => (activeStocksByBoard[board.id]?.length ?? 0) === 0)
    .map((board) => board.id);

  return {
    registry,
    boardStocks,
    activeStocksByBoard,
    removedStocksByBoard,
    emptyBoardKeys,
  };
}

/** 跟踪页左侧排序：未结束全部在上、已结束全部在下；组内置顶优先，再按时间倒序 */
export function sortTrackedBoards(boards: TrackedBoard[]): TrackedBoard[] {
  return [...boards].sort((a, b) => {
    const endedDiff = Number(a.status === "ended") - Number(b.status === "ended");
    if (endedDiff !== 0) return endedDiff;
    const pinnedDiff = Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt));
    if (pinnedDiff !== 0) return pinnedDiff;
    const timeA =
      a.status === "ended" ? a.endedAt ?? a.updatedAt : a.createdAt;
    const timeB =
      b.status === "ended" ? b.endedAt ?? b.updatedAt : b.createdAt;
    if (timeA !== timeB) return timeB.localeCompare(timeA);
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}

export function buildTrackedBoardRowInfos(
  boards: TrackedBoard[],
  stocks: TrackedBoardStock[]
): Record<string, TrackedBoardRowInfo> {
  const byBoard = new Map<string, TrackedBoardStock[]>();
  for (const stock of stocks) {
    const list = byBoard.get(stock.trackedBoardId);
    if (list) list.push(stock);
    else byBoard.set(stock.trackedBoardId, [stock]);
  }
  const infos: Record<string, TrackedBoardRowInfo> = {};
  for (const board of boards) {
    const list = byBoard.get(board.id) ?? [];
    let autoCount = 0;
    let manualCount = 0;
    let removedCount = 0;
    for (const stock of list) {
      if (stock.status === "removed") {
        removedCount += 1;
        continue;
      }
      if (stock.source === "manual") manualCount += 1;
      else autoCount += 1;
    }
    infos[board.id] = {
      sourceBoardKey: board.sourceBoardKey,
      sourceName: board.sourceName,
      sourceStartDate: board.sourceStartDate,
      sourceGroupedDate: board.sourceGroupedDate,
      sourceEndDate: board.sourceEndDate,
      status: board.status,
      endedAt: board.endedAt,
      endReason: board.endReason,
      pinnedAt: board.pinnedAt,
      createdAt: board.createdAt,
      autoCount,
      manualCount,
      removedCount,
    };
  }
  return infos;
}

/** 全局跟踪股票池去重为搜索选项（入池日取最早） */
export function buildStockOptions(baseBoardStocks: BoardStockRecord[]): StockOption[] {
  const map = new Map<string, StockOption>();
  for (const stock of baseBoardStocks) {
    const prev = map.get(stock.thscode);
    if (!prev || stock.joinedDate < prev.joinedDate) {
      map.set(stock.thscode, {
        thscode: stock.thscode,
        name: stock.name,
        ticker: stock.ticker,
        joinedDate: stock.joinedDate,
      });
    }
  }
  return [...map.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
}

// ---------------------------------------------------------------------------
// 本地降级（DEV_SKIP_AUTH / 无登录会话）：跟踪板块与股票存 localStorage
// ---------------------------------------------------------------------------

export const TRACKED_BOARDS_STORAGE_KEY = "astp-tracked-boards-v1";

export type LocalTrackedBoardsState = {
  boards: TrackedBoard[];
  stocks: TrackedBoardStock[];
};

export function normalizeLocalTrackedState(value: unknown): LocalTrackedBoardsState {
  const empty: LocalTrackedBoardsState = { boards: [], stocks: [] };
  if (!value || typeof value !== "object") return empty;
  const raw = value as Record<string, unknown>;
  const boards: TrackedBoard[] = [];
  if (Array.isArray(raw.boards)) {
    for (const item of raw.boards) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string" || typeof row.sourceBoardKey !== "string") continue;
      const status = row.status === "ended" ? "ended" : "active";
      boards.push({
        id: row.id,
        boardKey: row.id,
        sourceBoardKey: row.sourceBoardKey,
        sourceName: typeof row.sourceName === "string" ? row.sourceName : row.sourceBoardKey,
        sourceStartDate: typeof row.sourceStartDate === "string" ? row.sourceStartDate : "",
        sourceGroupedDate:
          typeof row.sourceGroupedDate === "string"
            ? row.sourceGroupedDate
            : typeof row.sourceStartDate === "string"
              ? row.sourceStartDate
              : "",
        sourceEndDate: typeof row.sourceEndDate === "string" ? row.sourceEndDate : null,
        name: typeof row.name === "string" ? row.name : row.sourceBoardKey,
        status,
        endedAt: status === "ended" && typeof row.endedAt === "string" ? row.endedAt : null,
        endReason:
          status === "ended" &&
          (row.endReason === "manual" || row.endReason === "inactive_10d")
            ? row.endReason
            : null,
        pinnedAt: typeof row.pinnedAt === "string" ? row.pinnedAt : null,
        isMainline: row.isMainline === true,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date().toISOString(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date().toISOString(),
      });
    }
  }
  const stocks: TrackedBoardStock[] = [];
  if (Array.isArray(raw.stocks)) {
    for (const item of raw.stocks) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      if (typeof row.trackedBoardId !== "string" || typeof row.thscode !== "string") continue;
      const status = row.status === "removed" ? "removed" : "active";
      stocks.push({
        trackedBoardId: row.trackedBoardId,
        thscode: row.thscode,
        name: typeof row.name === "string" ? row.name : row.thscode,
        ticker: typeof row.ticker === "string" ? row.ticker : row.thscode.split(".")[0],
        joinedDate: typeof row.joinedDate === "string" ? row.joinedDate : "",
        source: row.source === "manual" ? "manual" : "auto",
        status,
        removedAt: status === "removed" && typeof row.removedAt === "string" ? row.removedAt : null,
        historyStartDate: typeof row.historyStartDate === "string" ? row.historyStartDate : null,
        historyBackfilledAt:
          typeof row.historyBackfilledAt === "string" ? row.historyBackfilledAt : null,
      });
    }
  }
  return { boards, stocks };
}

export function loadLocalTrackedState(): LocalTrackedBoardsState {
  if (typeof window === "undefined") return { boards: [], stocks: [] };
  try {
    const raw = window.localStorage.getItem(TRACKED_BOARDS_STORAGE_KEY);
    if (!raw) return { boards: [], stocks: [] };
    return normalizeLocalTrackedState(JSON.parse(raw));
  } catch {
    return { boards: [], stocks: [] };
  }
}

export function saveLocalTrackedState(state: LocalTrackedBoardsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TRACKED_BOARDS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式等无法写入时忽略
  }
}

function newLocalId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** 本地降级：跟踪一个系统板块实例并复制其当前成员 */
export function createLocalTrackedBoard(input: {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  sourceBoardKey: string;
  name?: string;
}): TrackedBoard | null {
  const { registry, boardStocks, sourceBoardKey, name } = input;
  const record = registry[sourceBoardKey];
  if (!record) return null;
  const state = loadLocalTrackedState();
  const existing = state.boards.find((board) => board.sourceBoardKey === sourceBoardKey);
  if (existing) return existing;

  const now = new Date().toISOString();
  const id = newLocalId();
  const startDate = record.startDate || now.slice(0, 10);
  const board: TrackedBoard = {
    id,
    boardKey: id,
    sourceBoardKey,
    sourceName: record.name,
    sourceStartDate: startDate,
    sourceGroupedDate: record.groupedDates[0] ?? startDate,
    sourceEndDate: record.endDate,
    name: name?.trim() || record.name,
    status: "active",
    endedAt: null,
    endReason: null,
    pinnedAt: null,
    isMainline: false,
    createdAt: now,
    updatedAt: now,
  };
  const copied: TrackedBoardStock[] = boardStocks
    .filter((stock) => stock.boardKey === sourceBoardKey)
    .map((stock) => ({
      trackedBoardId: id,
      thscode: stock.thscode,
      name: stock.name,
      ticker: stock.ticker,
      joinedDate: stock.joinedDate || startDate,
      source: "auto",
      status: "active",
      removedAt: null,
      historyStartDate: null,
      historyBackfilledAt: null,
    }));
  saveLocalTrackedState({
    boards: [...state.boards, board],
    stocks: [...state.stocks, ...copied],
  });
  return board;
}
