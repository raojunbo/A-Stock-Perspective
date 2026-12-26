import type { GridRow, Recognition, TradingDay } from "./types";

export type PowerPoint = { date: string; value: number };

export type PowerLine = {
  /** 分组 key（板块实例 boardKey） */
  key: string;
  /** 分组展示名（板块名 · 创建日），图例展示用；合并板块为合并组名 */
  label: string;
  /** 龙头股名称 */
  name: string;
  thscode: string;
  points: PowerPoint[];
  /** 区间累计涨幅（%） */
  finalPct: number;
};

export type PowerChartData = {
  days: TradingDay[];
  lines: PowerLine[];
};

const RECOGNITION_WEIGHT: Record<Recognition, number> = {
  总龙头: 5,
  板块龙: 4,
  卡位龙1: 3,
  卡位龙2: 2,
  卡位龙3: 1,
};

function limitUpCount(row: GridRow): number {
  let count = 0;
  for (const cell of Object.values(row.cells)) {
    if (cell?.isLimitUp) count += 1;
  }
  return count;
}

/** 组内选龙头：人工标记优先，其次涨停天数最多，再按梯队序号靠前 */
function pickLeader(
  rows: GridRow[],
  recognition: Record<string, Recognition>
): GridRow {
  let best = rows[0];
  let bestWeight = -1;
  let bestLimitUps = -1;
  for (const row of rows) {
    const mark = recognition[row.id];
    const weight = mark ? RECOGNITION_WEIGHT[mark] ?? 0 : 0;
    const limitUps = limitUpCount(row);
    if (
      weight > bestWeight ||
      (weight === bestWeight && limitUps > bestLimitUps) ||
      (weight === bestWeight &&
        limitUps === bestLimitUps &&
        row.trackIndex < best.trackIndex)
    ) {
      best = row;
      bestWeight = weight;
      bestLimitUps = limitUps;
    }
  }
  return best;
}

/** 把一只股票在可见周期内的逐日涨跌幅复利累乘成上涨曲线 */
function buildPoints(row: GridRow, days: TradingDay[]): PowerPoint[] {
  const points: PowerPoint[] = [];
  let cumulative = 1;
  let started = false;
  for (const day of days) {
    const cell = row.cells[day.date];
    if (!cell) {
      if (started) {
        points.push({
          date: day.date,
          value: Math.round((cumulative - 1) * 10000) / 100,
        });
      }
      continue;
    }
    started = true;
    cumulative *= 1 + cell.changePct / 100;
    points.push({
      date: day.date,
      value: Math.round((cumulative - 1) * 10000) / 100,
    });
  }
  return points;
}

/**
 * 夺权图数据：每个分组取一只龙头，绘制其在本轮可见周期内的累计涨幅曲线，
 * 用来观察不同板块/题材龙头的兴起与消亡。
 */
export function buildPowerChart(input: {
  groups: { key: string; rows: GridRow[] }[];
  days: TradingDay[];
  recognition: Record<string, Recognition>;
  /** 分组 key -> 展示名（板块名 · 创建日）；缺省直接用 key */
  labels?: Record<string, string>;
  maxLines?: number;
}): PowerChartData {
  const { groups, days, recognition, labels, maxLines = 8 } = input;
  const lines: PowerLine[] = [];

  for (const group of groups) {
    if (group.rows.length === 0) continue;
    const leader = pickLeader(group.rows, recognition);
    const points = buildPoints(leader, days);
    if (points.length === 0) continue;
    lines.push({
      key: group.key,
      label: labels?.[group.key] ?? group.key,
      name: leader.displayName,
      thscode: leader.thscode,
      points,
      finalPct: points[points.length - 1].value,
    });
  }

  lines.sort((a, b) => b.finalPct - a.finalPct);
  return { days, lines: lines.slice(0, maxLines) };
}
