"use client";

import { useMemo, useState } from "react";
import type { SentimentDayStat, SentimentStage } from "@/lib/sentiment-cycle";

const STAGE_BADGE_CLASS: Record<SentimentStage, string> = {
  冰点: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
  启动: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  发酵: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  加速: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  高潮: "bg-red-500/15 text-red-700 dark:text-red-300",
  分歧: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  退潮: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-300",
};

const STAGE_BAR_CLASS: Record<SentimentStage, string> = {
  冰点: "bg-slate-400/60",
  启动: "bg-sky-400/80",
  发酵: "bg-amber-400/80",
  加速: "bg-orange-400/85",
  高潮: "bg-red-500/80",
  分歧: "bg-violet-400/80",
  退潮: "bg-zinc-400/60",
};

/** 趋势条最多展示的交易日数 */
const TREND_DAYS = 20;

export type MainlineOption = {
  boardKey: string;
  label: string;
};

type Props = {
  /** 与交易日对齐的情绪周期序列（升序） */
  series: SentimentDayStat[];
  /** 当前时间范围预设内可见的交易日 */
  visibleDates: string[];
  /** 当前锚定的主线板块展示名 */
  mainlineLabel: string;
  /** 主线是否来自用户手动指定 */
  mainlineIsManual: boolean;
  /** 自动认定结果展示名（用于下拉框「自动」选项） */
  defaultLabel: string;
  /** 手动指定候选板块 */
  options: MainlineOption[];
  /** 当前手动指定的板块 key；null = 自动认定 */
  manualKey: string | null;
  onChangeMainline: (boardKey: string | null) => void;
};

/** 顶部「短线情绪周期」条：以主线板块为锚点，展示当前阶段、主线指标、阶段走势与逐日明细 */
export function SentimentCycleBar({
  series,
  visibleDates,
  mainlineLabel,
  mainlineIsManual,
  defaultLabel,
  options,
  manualKey,
  onChangeMainline,
}: Props) {
  const [expanded, setExpanded] = useState(false);

  const visibleSeries = useMemo(() => {
    const visibleSet = new Set(visibleDates);
    const filtered = series.filter((item) => visibleSet.has(item.date));
    return filtered.length > 0 ? filtered : series;
  }, [series, visibleDates]);
  const trend = useMemo(() => visibleSeries.slice(-TREND_DAYS), [visibleSeries]);
  const latest = series[series.length - 1];

  if (!latest) return null;

  return (
    <div className="rounded-lg border border-line bg-surface/60 px-3 py-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="font-medium text-ink">短线情绪周期</span>
        <span
          className={`rounded px-1.5 py-0.5 text-xs font-medium leading-none ${STAGE_BADGE_CLASS[latest.stage]}`}
        >
          {latest.stage}
        </span>
        <span className="flex items-center gap-1 text-inkMuted">
          <span>主线板块</span>
          <span className="font-medium text-ink">{mainlineLabel}</span>
          <span className="text-[11px] text-inkDim">
            {mainlineIsManual ? "手动指定" : "自动 · 生命周期最长"}
          </span>
        </span>
        <label className="flex items-center gap-1 text-xs text-inkDim">
          <span>手动指定</span>
          <select
            value={manualKey ?? ""}
            onChange={(event) => onChangeMainline(event.target.value || null)}
            className="max-w-64 truncate rounded-md border border-line bg-canvas px-2 py-0.5 text-xs text-ink outline-none focus:border-amber-500/60"
          >
            <option value="">自动（{defaultLabel}）</option>
            {options.map((option) => (
              <option key={option.boardKey} value={option.boardKey}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-inkMuted">
          <span>
            涨停 <span className="font-medium text-ink">{latest.limitUpCount}</span> 家
          </span>
          <span>
            连板 <span className="font-medium text-ink">{latest.continuedCount}</span> 家
          </span>
          <span>
            最高 <span className="font-medium text-ink">{latest.maxBoard}</span> 板
          </span>
          <span>
            活口 <span className="font-medium text-ink">{latest.aliveCount}</span>
          </span>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="rounded-md border border-line px-2 py-0.5 text-xs leading-4 text-inkMuted transition-colors hover:text-ink"
          >
            {expanded ? "收起明细" : "展开明细"}
          </button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-inkDim">
          阶段走势（近 {trend.length} 个交易日）
        </span>
        <div
          className="flex items-end gap-0.5"
          role="img"
          aria-label="主线板块情绪阶段走势"
        >
          {trend.map((item) => (
            <span
              key={item.date}
              title={`${item.date} · ${item.stage} · 涨停 ${item.limitUpCount} 家 · 最高 ${item.maxBoard} 板`}
              className={`h-5 w-3 rounded-sm ${STAGE_BAR_CLASS[item.stage]}`}
            />
          ))}
        </div>
        {trend.length > 0 ? (
          <span className="text-[11px] text-inkDim">
            {trend[0].date} ~ {trend[trend.length - 1].date}
          </span>
        ) : null}
      </div>

      {expanded ? (
        <div className="mt-2 max-h-72 overflow-auto rounded border border-line">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="sticky top-0 bg-surface text-[11px] text-inkDim">
              <tr>
                <th className="px-2 py-1.5 font-normal">日期</th>
                <th className="px-2 py-1.5 font-normal">阶段</th>
                <th className="px-2 py-1.5 text-right font-normal">涨停家数</th>
                <th className="px-2 py-1.5 text-right font-normal">连板家数</th>
                <th className="px-2 py-1.5 text-right font-normal">最高板</th>
                <th className="px-2 py-1.5 text-right font-normal">活口</th>
              </tr>
            </thead>
            <tbody>
              {[...visibleSeries].reverse().map((item) => (
                <tr key={item.date} className="border-t border-line">
                  <td className="px-2 py-1 text-inkMuted">{item.date}</td>
                  <td className="px-2 py-1">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-medium leading-none ${STAGE_BADGE_CLASS[item.stage]}`}
                    >
                      {item.stage}
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right text-ink">{item.limitUpCount}</td>
                  <td className="px-2 py-1 text-right text-ink">{item.continuedCount}</td>
                  <td className="px-2 py-1 text-right text-ink">{item.maxBoard}</td>
                  <td className="px-2 py-1 text-right text-ink">{item.aliveCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
