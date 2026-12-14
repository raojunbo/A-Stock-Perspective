"use client";

import { useEffect, useMemo, useState } from "react";
import { EchelonGrid } from "@/components/EchelonGrid";
import { buildEchelonGrid } from "@/lib/echelon";
import {
  DEFAULT_TIME_RANGE_ID,
  filterTradingDays,
  loadTimeRangePreset,
  saveTimeRangePreset,
  TIME_RANGE_PRESETS,
  type TimeRangePresetId,
} from "@/lib/date-range";
import type { GeneratedMock } from "@/lib/mock-generate";
import {
  computeThemeLifecycles,
  filterActiveThemesForWindow,
  isThemeTrackedOnDate,
  THEME_END_PEAK_DRAWDOWN_RATIO,
} from "@/lib/theme-lifecycle";

type Props = {
  mock: GeneratedMock;
};

export function EchelonWorkbench({ mock }: Props) {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    setHydrated(true);
  }, []);

  const visibleDays = useMemo(
    () => filterTradingDays(mock.days, presetId),
    [mock.days, presetId]
  );

  const lifecycles = useMemo(() => computeThemeLifecycles(mock), [mock]);

  const gridData = useMemo(() => {
    const full = buildEchelonGrid({
      days: mock.days,
      limitUpByDay: mock.limitUpByDay,
      limitDownByDay: mock.limitDownByDay,
      extraQuotesByDay: mock.extraQuotesByDay,
    });

    const visibleSet = new Set(visibleDays.map((d) => d.date));
    const windowStart = visibleDays[0]?.date ?? "";
    const windowEnd = visibleDays[visibleDays.length - 1]?.date ?? "";
    const trackedThemes = filterActiveThemesForWindow(
      lifecycles,
      windowStart,
      windowEnd
    );
    const lifecycleByReason = new Map(lifecycles.map((lc) => [lc.reason, lc]));

    const rows = full.rows
      .filter((row) => trackedThemes.has(row.themeName))
      .map((row) => {
        const lc = lifecycleByReason.get(row.themeName);
        const cells: typeof row.cells = {};
        for (const [date, cell] of Object.entries(row.cells)) {
          if (!visibleSet.has(date)) continue;
          if (lc && !isThemeTrackedOnDate(lc, date)) continue;
          cells[date] = cell;
        }
        return { ...row, cells };
      })
      .filter((row) => Object.keys(row.cells).length > 0);

    return { days: visibleDays, rows };
  }, [mock, visibleDays, lifecycles]);

  const onPresetChange = (id: TimeRangePresetId) => {
    setPresetId(id);
    saveTimeRangePreset(id);
  };

  const presetLabel =
    TIME_RANGE_PRESETS.find((p) => p.id === presetId)?.label ?? "";

  return (
  <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="text-sm font-medium text-zinc-200">可见时间范围</div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500">
            左侧仅展示在跟踪期内的板块：点火后开始；最高板自阶段最高价回撤 ≥
            {Math.round(THEME_END_PEAK_DRAWDOWN_RATIO * 100)}% 自动结束。
            默认最近约 1 个月交易日，当前{" "}
            <span className="text-zinc-400">{visibleDays.length}</span> 列
            {visibleDays.length > 0 ? (
              <>
                {" "}
                （{visibleDays[0].date} ~{" "}
                {visibleDays[visibleDays.length - 1].date}）
              </>
            ) : null}
          </p>
        </div>
        <label className="flex shrink-0 flex-col gap-1 sm:items-end">
          <span className="text-[11px] text-zinc-600">设置</span>
          <select
            value={hydrated ? presetId : DEFAULT_TIME_RANGE_ID}
            onChange={(e) => onPresetChange(e.target.value as TimeRangePresetId)}
            className="min-w-[min(100%,240px)] rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 outline-none ring-amber-500/30 focus:ring-2"
          >
            {TIME_RANGE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="text-xs text-zinc-600">
        {presetLabel} · 在右侧数据区可横向滑动查看全部可见日期；左侧板块列固定。
      </p>

      <EchelonGrid data={gridData} themeLifecycles={lifecycles} />
    </div>
  );
}