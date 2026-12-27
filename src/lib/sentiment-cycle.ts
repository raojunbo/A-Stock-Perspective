import {
  CLIMAX_MIN_BOARD,
  computeBoardStage,
  createBoardStageState,
  type BoardDailyStat,
} from "@/lib/fuyao/concept-fusion";
import type { BoardRegistry, LimitUpPoolItem } from "@/lib/types";

/**
 * 短线情绪周期（以主线板块为锚点的 7 档阶段）：
 * 冰点 → 启动 → 发酵 → 加速 → 高潮 → 分歧 → 退潮
 *
 * 阶段推导复用板块周期规则（锚定高度 = 主线板块当日最高连板）：
 * - 冰点：无主线板块、主线启动前、主线结束后的空窗期；
 * - 启动 / 发酵 / 高潮 / 分歧 / 退潮：computeBoardStage 原样口径；
 * - 加速：锚定高度抬升且达到 3 板（低于高潮门槛 4 板）时的「发酵」升级显示。
 */

export const SENTIMENT_STAGES = [
  "冰点",
  "启动",
  "发酵",
  "加速",
  "高潮",
  "分歧",
  "退潮",
] as const;

export type SentimentStage = (typeof SENTIMENT_STAGES)[number];

/** 加速门槛：锚定高度抬升且达到该板数（高潮门槛之下） */
const ACCEL_MIN_BOARD = CLIMAX_MIN_BOARD - 1;

export type SentimentDayStat = {
  date: string;
  stage: SentimentStage;
  /** 主线板块当日涨停家数 */
  limitUpCount: number;
  /** 主线板块当日连板家数（连板数 ≥ 2） */
  continuedCount: number;
  /** 主线板块当日最高连板数 */
  maxBoard: number;
  /** 活口：今日涨停且昨日也在主线板块涨停的个股数 */
  aliveCount: number;
};

export type MainlineSelection = {
  boardKey: string | null;
  /** 是否来自用户手动指定（false = 默认自动认定） */
  isManual: boolean;
};

/**
 * 默认主线板块：仍在跟踪（endDate 为空）的板块中启动日最早（生命周期最长）者；
 * 同启动日取更早成组日，再按名称稳定排序。无跟踪中板块时返回 null。
 */
export function pickDefaultMainline(
  registry: BoardRegistry,
  latestDate: string
): string | null {
  const active = Object.values(registry)
    .filter((record) => !record.endDate && record.startDate <= latestDate)
    .sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        (a.groupedDates[0] ?? a.startDate).localeCompare(
          b.groupedDates[0] ?? b.startDate
        ) ||
        a.name.localeCompare(b.name, "zh-Hans-CN")
    );
  return active[0]?.boardKey ?? null;
}

/** 解析当前主线：手动指定优先（板块不存在时回退默认认定） */
export function resolveMainline(
  registry: BoardRegistry,
  manualKey: string | null | undefined,
  latestDate: string
): MainlineSelection {
  if (manualKey && registry[manualKey]) {
    return { boardKey: manualKey, isManual: true };
  }
  return { boardKey: pickDefaultMainline(registry, latestDate), isManual: false };
}

/**
 * 按主线板块逐日推导情绪周期阶段序列（与入参 days 一一对应、升序）。
 * 无主线或主线不在跟踪区间内的交易日统一记为「冰点」。
 */
export function buildSentimentCycle(input: {
  days: string[];
  boardKey: string | null;
  registry: BoardRegistry;
  /** 快照 limitUpByDay：date -> 当日各板块涨停条目（limit_up_reason = boardKey） */
  limitUpByDay: Record<string, LimitUpPoolItem[]>;
}): SentimentDayStat[] {
  const { days, boardKey, registry, limitUpByDay } = input;
  const record = boardKey ? registry[boardKey] : undefined;
  if (!record) {
    return days.map((date) => ({
      date,
      stage: "冰点",
      limitUpCount: 0,
      continuedCount: 0,
      maxBoard: 0,
      aliveCount: 0,
    }));
  }

  const state = createBoardStageState();
  const series: SentimentDayStat[] = [];
  let prevCodes: Set<string> | null = null;
  let prevStat: BoardDailyStat | undefined;

  for (const date of days) {
    const inLifecycle =
      date >= record.startDate && (!record.endDate || date <= record.endDate);
    if (!inLifecycle) {
      series.push({
        date,
        stage: "冰点",
        limitUpCount: 0,
        continuedCount: 0,
        maxBoard: 0,
        aliveCount: 0,
      });
      prevCodes = null;
      prevStat = undefined;
      continue;
    }

    const codes = new Set<string>();
    const ladder: Record<string, number> = {};
    let firstBoardCount = 0;
    let continuedCount = 0;
    let maxBoard = 0;
    const items = (limitUpByDay[date] ?? []).filter(
      (item) => item.limit_up_reason === record.boardKey
    );
    for (const item of items) {
      const cnt = item.continue_day_cnt;
      if (!cnt || cnt <= 0) continue;
      codes.add(item.thscode);
      ladder[cnt] = (ladder[cnt] ?? 0) + 1;
      if (cnt === 1) firstBoardCount += 1;
      else continuedCount += 1;
      if (cnt > maxBoard) maxBoard = cnt;
    }
    const aliveCount = prevCodes
      ? [...codes].filter((code) => prevCodes!.has(code)).length
      : 0;

    const stat: BoardDailyStat = {
      date,
      limitUpCount: codes.size,
      firstBoardCount,
      continuedCount,
      maxBoard,
      // 情绪周期以板块最高板为锚定高度（不依赖个人辨识度标记）
      anchorHeight: maxBoard,
      ladder,
      aliveCount,
      brokeCount: 0,
      sealRate: 1,
    };
    const rawStage = computeBoardStage(stat, prevStat, state, {
      ended: record.endDate === date,
    });
    const prevHeight = prevStat ? (prevStat.anchorHeight ?? prevStat.maxBoard) : 0;
    const stage: SentimentStage =
      rawStage === "发酵" &&
      maxBoard > prevHeight &&
      maxBoard >= ACCEL_MIN_BOARD
        ? "加速"
        : rawStage;

    series.push({
      date,
      stage,
      limitUpCount: stat.limitUpCount,
      continuedCount,
      maxBoard,
      aliveCount,
    });
    prevCodes = codes;
    prevStat = stat;
  }

  return series;
}
