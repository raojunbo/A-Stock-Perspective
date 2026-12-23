"use client";

import { useMemo, useState } from "react";
import type { BoardMergeGroup } from "@/lib/board-merge";

export type MergeCandidate = {
  boardKey: string;
  /** 展示名：分词 · 创建日期 */
  label: string;
  /** 最新交易日涨停家数，用于辨认同名实例 */
  latestCount: number;
};

type Props = {
  /** 已生效的合并组 */
  merges: BoardMergeGroup[];
  /** 可参与合并的板块（已排除已合并的） */
  candidates: MergeCandidate[];
  /** boardKey -> 展示名，用于展示组内成员 */
  boardLabels: Record<string, string>;
  onClose: () => void;
  onSubmit: (input: { name: string; boardKeys: string[] }) => void;
  onDelete: (groupKey: string) => void;
};

/** 用户级板块合并入口：只看不影响底层板块，合并结果只作用在本人视图 */
export function BoardMergeDialog({
  merges,
  candidates,
  boardLabels,
  onClose,
  onSubmit,
  onDelete,
}: Props) {
  const [keyword, setKeyword] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");

  const visible = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    if (!text) return candidates;
    return candidates.filter((item) => item.label.toLowerCase().includes(text));
  }, [candidates, keyword]);

  const toggle = (boardKey: string) => {
    setPicked((prev) =>
      prev.includes(boardKey)
        ? prev.filter((key) => key !== boardKey)
        : [...prev, boardKey]
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-3 py-10"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-lg border border-line bg-canvas shadow-2xl"
        role="dialog"
        aria-label="合并板块"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-surface px-3 py-2">
          <div>
            <p className="text-sm font-medium text-ink">合并板块</p>
            <p className="text-[11px] text-inkDim">
              只影响你自己的视图：网格、板块排序与周期演变图按合并口径重算，底层板块不变
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded px-2 py-1 text-[11px] text-inkMuted hover:bg-line hover:text-ink"
          >
            关闭
          </button>
        </div>

        {merges.length > 0 ? (
          <div className="max-h-36 shrink-0 overflow-y-auto border-b border-line/60 px-3 py-2">
            <p className="mb-1 text-[11px] font-medium text-inkMuted">
              已合并 {merges.length} 组
            </p>
            <ul className="flex flex-col gap-1">
              {merges.map((group) => (
                <li
                  key={group.groupKey}
                  className="flex items-center justify-between gap-2 rounded border border-line/60 bg-surface/60 px-2 py-1"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-ink">{group.name}</p>
                    <p className="truncate text-[10px] text-inkDim">
                      {group.boardKeys
                        .map((key) => boardLabels[key] ?? key)
                        .join("、")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDelete(group.groupKey)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-red-500 hover:bg-red-500/10"
                  >
                    解除
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2">
          <div className="flex items-center gap-2">
            <label htmlFor="merge-name" className="shrink-0 text-[11px] text-inkMuted">
              组名
            </label>
            <input
              id="merge-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="留空则取组内最早板块名"
              className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索板块名"
              className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
            />
            <span className="shrink-0 text-[11px] text-inkDim">已选 {picked.length}</span>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto rounded border border-line/60">
            {visible.map((item) => {
              const active = picked.includes(item.boardKey);
              return (
                <li key={item.boardKey}>
                  <button
                    type="button"
                    onClick={() => toggle(item.boardKey)}
                    aria-pressed={active}
                    className={`flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors ${
                      active
                        ? "bg-accent/10 font-medium text-accent"
                        : "text-inkMuted hover:bg-line/40 hover:text-ink"
                    }`}
                  >
                    <span
                      className={`flex h-3 w-3 shrink-0 items-center justify-center rounded-sm border text-[9px] leading-none ${
                        active ? "border-accent bg-accent text-onAccent" : "border-line"
                      }`}
                      aria-hidden
                    >
                      {active ? "✓" : ""}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <span className="shrink-0 text-[10px] text-inkDim">
                      今日 {item.latestCount}
                    </span>
                  </button>
                </li>
              );
            })}
            {visible.length === 0 ? (
              <li className="px-2 py-4 text-center text-[11px] text-inkDim">
                没有匹配的板块
              </li>
            ) : null}
          </ul>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-3 py-2">
          <p className="text-[11px] text-inkDim">
            成员按股票去重、入池日取最早，家数 / 最高板 / 阶段按合并后重算
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-line px-2 py-1 text-[11px] text-inkMuted hover:text-ink"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => picked.length >= 2 && onSubmit({ name, boardKeys: picked })}
              disabled={picked.length < 2}
              className="rounded bg-accent px-2.5 py-1 text-[11px] font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
            >
              保存合并（至少 2 个）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
