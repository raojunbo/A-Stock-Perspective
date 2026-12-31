import type { MarketDailyStat } from "@/lib/types";

type Props = {
  /** 当前交易日（YYYY-MM-DD） */
  date: string;
  stat?: MarketDailyStat;
};

function shortDate(date: string): string {
  return date ? date.slice(5) : "-";
}

/** 板块发现顶部全市场情绪条：单日涨停 / 跌停 / 炸板 / 连板家数 */
export function MarketSentimentBar({ date, stat }: Props) {
  if (!stat) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface/40 px-3 py-1.5 text-xs text-inkDim">
        <span className="font-medium text-inkMuted">全市场情绪</span>
        <span>
          {date
            ? `${shortDate(date)} 暂无数据，盘后任务抓取后显示`
            : "暂无数据，盘后任务抓取后显示"}
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-line bg-surface/40 px-3 py-1.5 text-xs">
      <span className="font-medium text-inkMuted">
        全市场 {shortDate(date)}
      </span>
      <span className="text-inkDim">
        涨停{" "}
        <span className="font-medium text-red-600 dark:text-red-400">
          {stat.limitUpCount}
        </span>
      </span>
      <span className="text-inkDim">
        跌停{" "}
        <span className="font-medium text-emerald-600 dark:text-emerald-400">
          {stat.limitDownCount}
        </span>
      </span>
      <span className="text-inkDim">
        炸板{" "}
        <span className="font-medium text-inkMuted">{stat.limitBreakCount}</span>
      </span>
      <span className="text-inkDim">
        连板{" "}
        <span className="font-medium text-red-600 dark:text-red-400">
          {stat.continuedCount}
        </span>
      </span>
    </div>
  );
}
