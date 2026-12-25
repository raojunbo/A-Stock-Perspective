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
  /** 永久合并：升级为独立的自定义板块，与成员板块共存且不可解除 */
  permanent?: boolean;
};

/** 临时合并（替换成员板块）的虚拟 key 前缀 */
const MERGE_BOARD_PREFIX = "merge:";
/** 永久合并（与成员板块共存）的自定义板块 key 前缀 */
const CUSTOM_BOARD_PREFIX = "custom:";

/** 未登录（含开发跳过鉴权）时合并配置的本地存储键 */
export const MERGE_STORAGE_KEY = "echelon-board-merges-v1";

/** 辨识度强弱，用于合并后同一股票的多板块标记择优 */
const RECOGNITION_RANK: Record<Recognition, number> = {
  总龙头: 3,
  龙头: 2,
  卡位: 1,
  其他: 0,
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
  /** 生效的自定义板块 key（custom:<groupKey>） */
  customBoardKeys: string[];
  /** 自定义板块 key -> 合并组 */
  customByBoardKey: Record<string, BoardMergeGroup>;
};

/**
 * 应用永久合并：生成「独立的自定义板块」**附加**到视图上，
 * 成员板块 A、B 保持原样（与临时合并的替换语义相反）。
 * - 创建日期取成员中最小的 startDate（与更早的成员板块一致）；
 * - 结束日期仅在成员全部结束时取最晚；
 * - 成员按 thscode 去重、入池日取最早；
 * - 成员板块已不存在时跳过，有效成员不足 2 个则整组不生效。
 */
export function applyCustomBoards(input: {
  registry: BoardRegistry;
  boardStocks: BoardStockRecord[];
  groups?: BoardMergeGroup[];
}): BoardCustomResult {
  const { registry, boardStocks, groups = [] } = input;
  const customRegistry: BoardRegistry = { ...registry };
  const customByBoardKey: Record<string, BoardMergeGroup> = {};
  const customBoardKeys: string[] = [];
  /** 自定义板块 key -> (thscode -> 成员记录)，同一股票取最早入池日 */
  const membersByCustom = new Map<string, Map<string, BoardStockRecord>>();

  for (const group of groups) {
    if (!group.permanent) continue;
    const boardKeys = [...new Set(group.boardKeys)].filter((key) => registry[key]);
    if (boardKeys.length < 2) continue;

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
    const boardKey = customBoardKey(group.groupKey);
    const record: BoardRecord = {
      boardKey,
      name: group.name.trim() || earliest.name,
      startDate: earliest.startDate,
      endDate,
      groupedDates: [...new Set(records.flatMap((item) => item.groupedDates))].sort(),
      createdAt: earliest.createdAt,
      updatedAt: earliest.updatedAt,
    };
    customRegistry[boardKey] = record;
    customByBoardKey[boardKey] = group;
    customBoardKeys.push(boardKey);
    membersByCustom.set(boardKey, new Map());
  }

  if (customBoardKeys.length === 0) {
    return { registry, boardStocks, customBoardKeys: [], customByBoardKey: {} };
  }

  const result: BoardStockRecord[] = [...boardStocks];
  for (const stock of boardStocks) {
    for (const [boardKey, group] of Object.entries(customByBoardKey)) {
      if (!group.boardKeys.includes(stock.boardKey)) continue;
      const byCode = membersByCustom.get(boardKey)!;
      const prev = byCode.get(stock.thscode);
      if (!prev || stock.joinedDate < prev.joinedDate) byCode.set(stock.thscode, stock);
    }
  }
  for (const [boardKey, byCode] of membersByCustom) {
    for (const stock of byCode.values()) {
      result.push({ ...stock, boardKey });
    }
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
