"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { monthLabel } from "@/lib/boards/discover-month";

/** 只选月份的日历选择器：年切换 + 12 个月格子，无可选数据的月份禁用并置灰 */
export function MonthCalendarPicker({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string;
  options: string[];
  disabled?: boolean;
  onChange: (month: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(() => Number(value.slice(0, 4)));
  const containerRef = useRef<HTMLDivElement | null>(null);
  const optionSet = useMemo(() => new Set(options), [options]);
  const years = useMemo(
    () =>
      [...new Set(options.map((month) => Number(month.slice(0, 4))))].sort(
        (a, b) => a - b
      ),
    [options]
  );
  const minYear = years[0] ?? viewYear;
  const maxYear = years[years.length - 1] ?? viewYear;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (!prev) setViewYear(Number(value.slice(0, 4)));
      return !prev;
    });
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="选择月份"
        className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs leading-4 text-ink outline-none transition-colors hover:border-accent/40 focus:border-accent/60 disabled:opacity-60"
      >
        <svg
          viewBox="0 0 20 20"
          className="h-3.5 w-3.5 shrink-0 text-inkMuted"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          aria-hidden
        >
          <rect x="3" y="4.5" width="14" height="12" rx="2" />
          <path d="M3 8.5h14M7 3v3M13 3v3" />
        </svg>
        <span>{monthLabel(value)}</span>
        <svg
          viewBox="0 0 20 20"
          className={`h-3 w-3 shrink-0 text-inkMuted transition-transform ${
            open ? "rotate-180" : ""
          }`}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          aria-hidden
        >
          <path d="M5 7.5l5 5 5-5" />
        </svg>
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="选择月份"
          className="absolute left-0 top-full z-30 mt-1 w-60 rounded-lg border border-line bg-canvas p-3 shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setViewYear((year) => year - 1)}
              disabled={viewYear <= minYear}
              aria-label="上一年"
              className="rounded px-1.5 py-0.5 text-sm leading-none text-inkMuted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
            >
              ‹
            </button>
            <span className="text-sm font-medium text-ink">{viewYear}年</span>
            <button
              type="button"
              onClick={() => setViewYear((year) => year + 1)}
              disabled={viewYear >= maxYear}
              aria-label="下一年"
              className="rounded px-1.5 py-0.5 text-sm leading-none text-inkMuted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
            >
              ›
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 12 }, (_, index) => index + 1).map((m) => {
              const month = `${viewYear}-${String(m).padStart(2, "0")}`;
              const enabled = optionSet.has(month);
              const selected = month === value;
              return (
                <button
                  key={month}
                  type="button"
                  disabled={!enabled}
                  onClick={() => {
                    onChange(month);
                    setOpen(false);
                  }}
                  className={`rounded-md py-1.5 text-xs transition-colors ${
                    selected
                      ? "bg-accent font-medium text-onAccent"
                      : enabled
                        ? "text-ink hover:bg-surface"
                        : "cursor-not-allowed bg-line/40 text-inkDim"
                  }`}
                >
                  {m}月
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
