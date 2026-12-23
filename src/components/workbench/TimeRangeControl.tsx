"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_TIME_RANGE_ID,
  loadTimeRangePreset,
  setTimeRangePreset,
  subscribeTimeRangePreset,
  TIME_RANGE_PRESETS,
  type TimeRangePresetId,
} from "@/lib/date-range";

export function TimeRangeControl() {
  const [presetId, setPresetId] = useState<TimeRangePresetId>(DEFAULT_TIME_RANGE_ID);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setPresetId(loadTimeRangePreset());
    setHydrated(true);
    return subscribeTimeRangePreset(setPresetId);
  }, []);

  const presetLabel = TIME_RANGE_PRESETS.find((p) => p.id === presetId)?.label ?? "";

  return (
    <div className="flex min-w-0 items-center gap-3">
      <p className="hidden min-w-0 truncate text-[11px] text-inkDim xl:block">
        {presetLabel}
      </p>
      <label className="flex shrink-0 items-center gap-2">
        <span className="text-[11px] text-inkDim">设置</span>
        <select
          value={hydrated ? presetId : DEFAULT_TIME_RANGE_ID}
          onChange={(e) => setTimeRangePreset(e.target.value as TimeRangePresetId)}
          className="rounded-md border border-lineStrong bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none ring-amber-500/30 focus:ring-2"
        >
          {TIME_RANGE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
