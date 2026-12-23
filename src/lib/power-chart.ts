import type { GridRow, Recognition, TradingDay } from "./types";

export type PowerPoint = { date: string; value: number };

export type PowerLine = {
  /** 分组名（板块名或题材名） */
  key: string;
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
  总龙头: 3,
  龙头: 2,
  卡位: 1,
  其他: 0,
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
    const weight = RECOGNITION_WEIGHT[recognition[row.id] ?? "其他"] ?? 0;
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
  maxLines?: number;
}): PowerChartData {
  const { groups, days, recognition, maxLines = 8 } = input;
  const lines: PowerLine[] = [];

  for (const group of groups) {
    if (group.rows.length === 0) continue;
    const leader = pickLeader(group.rows, recognition);
    const points = buildPoints(leader, days);
    if (points.length === 0) continue;
    lines.push({
      key: group.key,
      name: leader.displayName,
      thscode: leader.thscode,
      points,
      finalPct: points[points.length - 1].value,
    });
  }

  lines.sort((a, b) => b.finalPct - a.finalPct);
  return { days, lines: lines.slice(0, maxLines) };
}
