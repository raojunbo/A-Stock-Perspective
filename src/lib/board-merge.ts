import type {
  BoardRecord,
  BoardRegistry,
  BoardStockRecord,
  Recognition,
} from "@/lib/types";

/**
 * 用户级板块合并（纯视图变换）：
 * - 底层事实层仍是固定规则切出的板块实例（board_registry / board_stocks），不因合并而改动；
 * - 每个用户可把若干板块实例合成一个「虚拟板块」，只影响本人看到的网格、板块排序与周期演变图；
 * - 实现方式是把虚拟板块塞进 registry / boardStocks，再走同一套快照计算，
 *   因此家数、最高板、阶段、排序与未合并时完全同口径。
 */

export type BoardMergeGroup = {
  /** 组标识：成员板块 key 排序后拼接，同一组合天然复用同一 id */
  groupKey: string;
  /** 组名，默认取组内最早创建的板块名 */
  name: string;
  /** 被合并的板块实例 key（board_registry.board_key） */
  boardKeys: string[];
  /** 展示层适配自定义板块时使用；临时合并本身不带 */
  permanent?: boolean;
};

/** 用户自定义板块（永久合并产物）：独立实体，与成员系统板块共存 */
export type UserCustomBoard = {
  id: string;
  /** 视图 key：custom:<id> 或迁移过来的 custom:<旧 groupKey> */
  boardKey: string;
  name: string;
  /** 成员系统板块 board_key 数组 */
  memberBoardKeys: string[];
  createdAt: string;
  updatedAt: string;
};

/** 自定义板块股票池记录：member = 成员并集自动维护；manual = 用户手动额外添加 */
export type CustomBoardStockRecord = BoardStockRecord & {
  source: "member" | "manual";
};

/** 弹窗里提交的手动股票 */
export type ManualStockInput = {
  thscode: string;
  name: string;
  ticker: string;
  joinedDate: string;
};

/** 弹窗搜索可选手动股票的选项 */
export type StockOption = {
  thscode: string;
  name: string;
  ticker: string;
  joinedDate: string;
};

/** 临时合并（替换成员板块）的虚拟 key 前缀 */
const MERGE_BOARD_PREFIX = "merge:";
/** 永久合并（与成员板块共存）的自定义板块 key 前缀 */
const CUSTOM_BOARD_PREFIX = "custom:";

/** 板块跟踪页：临时合并配置的本地存储键 */
export const MERGE_STORAGE_KEY = "astp-tracked-board-merges-v1";
/** 板块跟踪页：永久合并（自定义板块）定义与手动股票的本地存储键 */
export const CUSTOM_BOARDS_STORAGE_KEY = "astp-tracked-custom-boards-v1";

/** 辨识度强弱，用于合并后同一股票的多板块标记择优 */
const RECOGNITION_RANK: Record<Recognition, number> = {
  总龙头: 5,
  板块龙: 4,
  卡位龙1: 3,
  卡位龙2: 2,
  卡位龙3: 1,
};

/** 一组板块的稳定标识（成员顺序无关） */
export function createMergeGroupKey(boardKeys: string[]): string {
  return [...new Set(boardKeys)].sort().join("+");
}

/** 虚拟板块 key */
export function mergeBoardKey(groupKey: string): string {
  return `${MERGE_BOARD_PREFIX}${groupKey}`;
}

/** 自定义板块 key（永久合并产物，与成员板块共存） */
export function customBoardKey(groupKey: string): string {
  return `${CUSTOM_BOARD_PREFIX}${groupKey}`;
}

export function isMergeBoardKey(boardKey: string): boolean {
  return boardKey.startsWith(MERGE_BOARD_PREFIX);
}

export function isCustomBoardKey(boardKey: string): boolean {
  return boardKey.startsWith(CUSTOM_BOARD_PREFIX);
}

/** 任意虚拟板块（临时合并或自定义板块） */
export function isVirtualBoardKey(boardKey: string): boolean {
  return isMergeBoardKey(boardKey) || isCustomBoardKey(boardKey);
}

/** 虚拟板块 key -> 合并组标识 */
export function mergeGroupKeyOf(boardKey: string): string {
  if (isCustomBoardKey(boardKey)) return boardKey.slice(CUSTOM_BOARD_PREFIX.length);
  return isMergeBoardKey(boardKey) ? boardKey.slice(MERGE_BOARD_PREFIX.length) : boardKey;
}

export type BoardMergeResult = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  /** 原始 boardKey -> 合并后 boardKey（未参与合并的板块映射到自身） */
  aliasByBoardKey: Record<string, string>;
  /** 实际生效的合并组（成员不足 2 个或板块已不存在的不生效） */
  merges: BoardMergeGroup[];
};

/**
 * 应用用户合并组：
 * - 虚拟板块 startDate 取组内最早、endDate 仅在组内全部结束时取最晚（区间并集）；
 * - 成员按 thscode 去重，入池日取最早（合并后家数/最高板/阶段按合并口径重算）；
 * - 同一板块被多个组合引用时，以先出现的组为准。
 */
export function applyBoardMerges(input: {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  merges?: BoardMergeGroup[];
}): BoardMergeResult {
  const { registry, boardStocks, merges = [] } = input;
  const aliasByBoardKey: Record<string, string> = {};
  const effective: BoardMergeGroup[] = [];
  const usedBoardKeys = new Set<string>();
  const mergedRegistry: BoardRegistry = { ...registry };

  for (const merge of merges) {
    // 永久合并是「附加板块」，不做替换，交给 applyCustomBoards
    if (merge.permanent) continue;
    const boardKeys = [...new Set(merge.boardKeys)].filter(
      (key) => registry[key] && !usedBoardKeys.has(key)
    );
    if (boardKeys.length < 2) continue;
    boardKeys.forEach((key) => usedBoardKeys.add(key));

    const records = boardKeys.map((key) => registry[key]);
    const earliest = [...records].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    )[0];
    const allEnded = records.every((record) => Boolean(record.endDate));
    const endDate = allEnded
      ? records.reduce(
          (max, record) => (record.endDate! > max ? record.endDate! : max),
          records[0].endDate!
        )
      : null;
    const boardKey = mergeBoardKey(merge.groupKey);
    const record: BoardRecord = {
      boardKey,
      name: merge.name.trim() || earliest.name,
      startDate: earliest.startDate,
      endDate,
      groupedDates: [...new Set(records.flatMap((item) => item.groupedDates))].sort(),
      createdAt: earliest.createdAt,
      updatedAt: earliest.updatedAt,
    };

    for (const key of boardKeys) {
      aliasByBoardKey[key] = boardKey;
      delete mergedRegistry[key];
    }
    mergedRegistry[boardKey] = record;
    effective.push({ ...merge, boardKeys });
  }

  if (effective.length === 0) {
    return { registry, boardStocks, aliasByBoardKey, merges: [] };
  }

  const stocksByMergedBoard = new Map<string, Map<string, BoardStockRecord>>();
  const result: BoardStockRecord[] = [];
  for (const stock of boardStocks) {
    const target = aliasByBoardKey[stock.boardKey];
    if (!target) {
      result.push(stock);
      continue;
    }
    let byCode = stocksByMergedBoard.get(target);
    if (!byCode) {
      byCode = new Map();
      stocksByMergedBoard.set(target, byCode);
    }
    const prev = byCode.get(stock.thscode);
    if (!prev || stock.joinedDate < prev.joinedDate) byCode.set(stock.thscode, stock);
  }
  for (const [boardKey, byCode] of stocksByMergedBoard) {
    for (const stock of byCode.values()) {
      result.push({ ...stock, boardKey });
    }
  }

  return {
    registry: mergedRegistry,
    boardStocks: result,
    aliasByBoardKey,
    merges: effective,
  };
}

export type BoardCustomResult = {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  /** 生效的自定义板块 key（custom:...） */
  customBoardKeys: string[];
  /** 自定义板块 key -> 展示适配的合并组信息 */
  customByBoardKey: Record<string, BoardMergeGroup>;
};

/**
 * 按成员集合从全局股票池生成自定义板块的 member 股票（按 thscode 去重、入池日取最早）。
 * 与 DB 触发器 rebuild_custom_board_stocks 同口径，用于客户端乐观更新 / localStorage。
 */
export function buildCustomBoardStockUnion(input: {
  baseBoardStocks: BoardStockRecord[];
  memberBoardKeys: string[];
  targetBoardKey: string;
}): CustomBoardStockRecord[] {
  const { baseBoardStocks, memberBoardKeys, targetBoardKey } = input;
  const memberSet = new Set(memberBoardKeys);
  const byCode = new Map<string, BoardStockRecord>();
  for (const stock of baseBoardStocks) {
    if (!memberSet.has(stock.boardKey)) continue;
    const prev = byCode.get(stock.thscode);
    if (!prev || stock.joinedDate < prev.joinedDate) byCode.set(stock.thscode, stock);
  }
  return [...byCode.values()].map((stock) => ({
    ...stock,
    boardKey: targetBoardKey,
    source: "member" as const,
  }));
}

/** 合成自定义板块最终股票池：成员股票 + 手动股票（同 thscode 时手动覆盖，匹配 DB 行为） */
export function mergeCustomBoardStocks(input: {
  memberStocks: CustomBoardStockRecord[];
  manualStocks: ManualStockInput[];
  targetBoardKey: string;
}): CustomBoardStockRecord[] {
  const byCode = new Map<string, CustomBoardStockRecord>();
  for (const stock of input.memberStocks) byCode.set(stock.thscode, stock);
  for (const item of input.manualStocks) {
    byCode.set(item.thscode, {
      boardKey: input.targetBoardKey,
      thscode: item.thscode,
      name: item.name,
      ticker: item.ticker,
      joinedDate: item.joinedDate,
      source: "manual",
    });
  }
  return [...byCode.values()];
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

/**
 * 把用户的自定义板块（独立数据表）附加到视图上：
 * - 元信息从当前成员在全局 baseRegistry 的记录推导；
 * - 股票池直接采用独立表落库的 customBoardStocks（不再从成员求并集）；
 * - 成员板块 A、B 保持原样，与临时合并的替换语义互不影响。
 */
export function applyCustomBoards(input: {
  baseRegistry: BoardRegistry;
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  customBoards?: UserCustomBoard[];
  customBoardStocks?: CustomBoardStockRecord[];
}): BoardCustomResult {
  const {
    baseRegistry,
    registry,
    boardStocks,
    customBoards = [],
    customBoardStocks = [],
  } = input;
  const customRegistry: BoardRegistry = { ...registry };
  const customByBoardKey: Record<string, BoardMergeGroup> = {};
  const customBoardKeys: string[] = [];
  const validKeySet = new Set<string>();

  for (const board of customBoards) {
    const boardKeys = [...new Set(board.memberBoardKeys)].filter(
      (key) => baseRegistry[key]
    );
    if (boardKeys.length < 2) continue;

    const records = boardKeys.map((key) => baseRegistry[key]);
    const earliest = [...records].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    )[0];
    const allEnded = records.every((record) => Boolean(record.endDate));
    const endDate = allEnded
      ? records.reduce(
          (max, record) => (record.endDate! > max ? record.endDate! : max),
          records[0].endDate!
        )
      : null;
    const record: BoardRecord = {
      boardKey: board.boardKey,
      name: board.name.trim() || earliest.name,
      startDate: earliest.startDate,
      endDate,
      groupedDates: [...new Set(records.flatMap((item) => item.groupedDates))].sort(),
      createdAt: earliest.createdAt,
      updatedAt: board.updatedAt,
    };
    customRegistry[board.boardKey] = record;
    customBoardKeys.push(board.boardKey);
    validKeySet.add(board.boardKey);
    customByBoardKey[board.boardKey] = {
      groupKey: board.boardKey.startsWith(CUSTOM_BOARD_PREFIX)
        ? board.boardKey.slice(CUSTOM_BOARD_PREFIX.length)
        : board.boardKey,
      name: record.name,
      boardKeys,
      permanent: true,
    };
  }

  if (customBoardKeys.length === 0) {
    return { registry, boardStocks, customBoardKeys: [], customByBoardKey: {} };
  }

  const result: BoardStockRecord[] = [...boardStocks];
  for (const stock of customBoardStocks) {
    if (!validKeySet.has(stock.boardKey)) continue;
    result.push(stock);
  }

  return {
    registry: customRegistry,
    boardStocks: result,
    customBoardKeys,
    customByBoardKey,
  };
}

/**
 * 合并后重映射辨识度标记（key = `${boardKey}|${thscode}`）：
 * 同一股票在多个成员板块里的标记，取最强的一档。
 */
export function remapRecognition(
  marks: Record<string, Recognition> | undefined,
  aliasByBoardKey: Record<string, string>
): Record<string, Recognition> | undefined {
  if (!marks) return marks;
  const result: Record<string, Recognition> = {};
  for (const [rowId, mark] of Object.entries(marks)) {
    const separator = rowId.lastIndexOf("|");
    if (separator < 0) {
      result[rowId] = mark;
      continue;
    }
    const boardKey = rowId.slice(0, separator);
    const target = `${aliasByBoardKey[boardKey] ?? boardKey}${rowId.slice(separator)}`;
    const prev = result[target];
    if (!prev || RECOGNITION_RANK[mark] > RECOGNITION_RANK[prev]) {
      result[target] = mark;
    }
  }
  return result;
}

/** 本地存储读回时做结构校验，脏数据直接丢弃 */
export function normalizeMergeGroups(value: unknown): BoardMergeGroup[] {
  if (!Array.isArray(value)) return [];
  const result: BoardMergeGroup[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const boardKeys = Array.isArray(raw.boardKeys)
      ? raw.boardKeys.filter((key): key is string => typeof key === "string" && key.length > 0)
      : [];
    if (boardKeys.length < 2) continue;
    result.push({
      groupKey:
        typeof raw.groupKey === "string" && raw.groupKey
          ? raw.groupKey
          : createMergeGroupKey(boardKeys),
      name: typeof raw.name === "string" ? raw.name : "",
      boardKeys: [...new Set(boardKeys)],
      permanent: raw.permanent === true,
    });
  }
  return result;
}
