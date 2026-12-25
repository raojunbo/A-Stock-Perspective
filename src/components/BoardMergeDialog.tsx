"use client";

import { useMemo, useState } from "react";
import type { BoardMergeGroup } from "@/lib/board-merge";

export type MergeCandidate = {
  boardKey: string;
  /** 板块分词名 */
  name: string;
  /** 入池日期（YYYY-MM-DD），右侧按月份分组 */
  startDate: string;
  /** 展示名：分词 · 创建日期 */
  label: string;
  /** 最新交易日涨停家数，用于辨认同名实例 */
  latestCount: number;
  /** 已归属的合并组；编辑该组时可重新勾选，属于别的组时不可选 */
  groupKey?: string;
};

/** 弹窗内的分区标题：左侧色条 + 标题 + 计数徽标 + 右侧细分隔线 */
function SectionTitle({ title, badge }: { title: string; badge?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="h-3 w-0.5 shrink-0 rounded-full bg-accent/70" aria-hidden />
      <span className="shrink-0 text-xs font-semibold text-ink">{title}</span>
      {badge ? (
        <span className="shrink-0 rounded bg-line/70 px-1 text-[11px] font-normal text-inkMuted">
          {badge}
        </span>
      ) : null}
      <span className="h-px flex-1 bg-line/50" aria-hidden />
    </div>
  );
}

type Props = {
  merges: BoardMergeGroup[];
  /** 全部板块（含已合并的，靠 groupKey 区分） */
  candidates: MergeCandidate[];
  /** boardKey -> 展示名，用于展示组内成员 */
  boardLabels: Record<string, string>;
  onClose: () => void;
  /** boardKeys 少于 2 个且带 replaceGroupKey 时表示解除该组 */
  onSubmit: (input: { name: string; boardKeys: string[]; replaceGroupKey?: string }) => void;
  onDelete: (groupKey: string) => void;
  /** 永久合并：升级为独立的自定义板块（不可解除、仅可改名） */
  onMakePermanent: (groupKey: string) => void;
};

/**
 * 用户级板块合并入口（左右两栏）：
 * - 左栏：已合并的组（可编辑/解除/点掉子板块）+ 新建/编辑区的组名与已选
 * - 右栏：搜索板块并勾选
 */
export function BoardMergeDialog({
  merges,
  candidates,
  boardLabels,
  onClose,
  onSubmit,
  onDelete,
  onMakePermanent,
}: Props) {
  const [keyword, setKeyword] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  /** 待二次确认「永久合并」的组 */
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const editing = editingKey
    ? merges.find((item) => item.groupKey === editingKey)
    : undefined;
  /** 永久板块的成员已锁定，只能改名 */
  const editingPermanent = editing?.permanent === true;

  const candidateByKey = useMemo(() => {
    const map = new Map<string, MergeCandidate>();
    for (const item of candidates) map.set(item.boardKey, item);
    return map;
  }, [candidates]);

  const visible = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return candidates.filter((item) => {
      // 已被其它合并组占用的板块不参与本次选择
      if (item.groupKey && item.groupKey !== editingKey) return false;
      return text ? item.label.toLowerCase().includes(text) : true;
    });
  }, [candidates, keyword, editingKey]);

  /** 右栏按月份分组：同一月份一行三个板块，月份倒序 */
  const monthGroups = useMemo(() => {
    const map = new Map<string, MergeCandidate[]>();
    for (const item of visible) {
      const month = item.startDate ? item.startDate.slice(0, 7) : "未知月份";
      const list = map.get(month);
      if (list) list.push(item);
      else map.set(month, [item]);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [visible]);

  const labelOf = (boardKey: string) =>
    candidateByKey.get(boardKey)?.label ?? boardLabels[boardKey] ?? boardKey;

  const toggle = (boardKey: string) => {
    // 改名态下成员锁定
    if (editingPermanent) return;
    setPicked((prev) =>
      prev.includes(boardKey)
        ? prev.filter((key) => key !== boardKey)
        : [...prev, boardKey]
    );
  };

  const startEdit = (group: BoardMergeGroup) => {
    setEditingKey(group.groupKey);
    setPicked([...group.boardKeys]);
    setName(group.name);
    setKeyword("");
    setConfirmKey(null);
  };

  const clearForm = () => {
    setEditingKey(null);
    setPicked([]);
    setName("");
    setKeyword("");
    setConfirmKey(null);
  };

  /** 组名与现有板块重名时给软提示（不阻断保存） */
  const duplicateName = useMemo(() => {
    const value = name.trim();
    if (!value) return null;
    const hit = candidates.find((item) => item.name === value);
    return hit ? hit.name : null;
  }, [name, candidates]);

  /** 直接把某个子板块移出该组（剩不足 2 个时整组解除）；正在编辑该组时只改选择区，保存后生效 */
  const removeMember = (group: BoardMergeGroup, boardKey: string) => {
    if (editingKey === group.groupKey) {
      setPicked((prev) => prev.filter((key) => key !== boardKey));
      return;
    }
    onSubmit({
      name: group.name,
      boardKeys: group.boardKeys.filter((key) => key !== boardKey),
      replaceGroupKey: group.groupKey,
    });
  };

  const canSubmit = picked.length >= 2;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/60 px-3 py-6"
      onClick={onClose}
    >
      <div
        className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-line bg-canvas shadow-2xl"
        role="dialog"
        aria-label="合并板块"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-surface px-3 py-2">
          <div>
            <p className="text-sm font-medium text-ink">合并板块</p>
            <p className="text-xs text-inkDim">
              只影响你自己的视图：网格、板块排序与周期演变图按合并口径重算，底层板块不变
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded px-2 py-1 text-xs text-inkMuted hover:bg-line hover:text-ink"
          >
            关闭
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:grid-cols-[340px_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)]">
          {/* 左栏：上半新建/编辑，下半已合并组 */}
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-line/60 sm:border-b-0 sm:border-r">
            <div className="flex shrink-0 flex-col gap-1.5 border-b border-line/60 px-3 py-2">
              <SectionTitle
                title={
                  editing
                    ? `${editingPermanent ? "改名" : "编辑"}「${editing.name}」`
                    : "新建合并"
                }
              />
              <div className="flex items-center gap-2">
                <label
                  htmlFor="merge-name"
                  className="shrink-0 text-xs text-inkMuted"
                >
                  组名
                </label>
                <input
                  id="merge-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="留空则取组内最早板块名"
                  className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
                />
              </div>
              {duplicateName ? (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  与已有板块「{duplicateName}」重名，建议换个名字便于区分（仍可保存）
                </p>
              ) : null}
              <div className="max-h-20 overflow-y-auto">
                {picked.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {picked.map((key) =>
                      editingPermanent ? (
                        <span
                          key={key}
                          className="flex items-center gap-1 rounded border border-line/70 bg-surface px-1.5 py-0.5 text-[11px] text-inkMuted"
                        >
                          <span className="max-w-[130px] truncate">{labelOf(key)}</span>
                        </span>
                      ) : (
                        <button
                          key={key}
                          type="button"
                          onClick={() => toggle(key)}
                          title="点击移出"
                          className="flex items-center gap-1 rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/15"
                        >
                          <span className="max-w-[130px] truncate">{labelOf(key)}</span>
                          <span aria-hidden>×</span>
                        </button>
                      )
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-inkDim">右侧勾选板块后显示在这里</p>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-inkDim">
                  {editingPermanent
                    ? `成员已锁定 ${picked.length} 个，仅可改名`
                    : `共 ${picked.length} 个，至少 2 个`}
                </span>
                <div className="flex shrink-0 gap-1.5">
                  {editing ? (
                    <button
                      type="button"
                      onClick={clearForm}
                      className="rounded border border-line px-2 py-1 text-xs text-inkMuted hover:text-ink"
                    >
                      {editingPermanent ? "取消" : "取消编辑"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      if (!canSubmit) return;
                      onSubmit({
                        name,
                        boardKeys: picked,
                        replaceGroupKey: editingKey ?? undefined,
                      });
                      onClose();
                    }}
                    disabled={!canSubmit}
                    className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {editing ? (editingPermanent ? "保存名称" : "保存修改") : "保存合并"}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 py-2">
              <div className="shrink-0">
                <SectionTitle title="已合并" badge={`${merges.length} 组`} />
                <p className="mt-1 text-[11px] text-inkDim">
                  点「编辑」增减成员；点「永久合并」升级为独立的自定义板块，之后不可解除
                </p>
              </div>
              <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
                {merges.length === 0 ? (
                  <li className="rounded border border-dashed border-line px-2 py-4 text-center text-xs text-inkDim">
                    还没有合并组，在右侧选 2 个以上板块新建
                  </li>
                ) : null}
                {merges.map((group) => {
                  const active = editingKey === group.groupKey;
                  return (
                    <li
                      key={group.groupKey}
                      className={`shrink-0 rounded border px-2 py-1 ${
                        active
                          ? "border-accent/40 bg-accent/5"
                          : "border-line/60 bg-surface/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex min-w-0 items-center gap-1 text-sm font-medium text-ink">
                          <span className="min-w-0 truncate">{group.name}</span>
                          {group.permanent ? (
                            <span className="shrink-0 rounded bg-accent/10 px-1 text-[10px] font-normal text-accent">
                              自定义
                            </span>
                          ) : null}
                        </p>
                        <div className="flex shrink-0 items-center gap-1">
                          {group.permanent ? (
                            <button
                              type="button"
                              onClick={() => (active ? clearForm() : startEdit(group))}
                              className="rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                            >
                              {active ? "取消改名" : "改名"}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => (active ? clearForm() : startEdit(group))}
                                className="rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                              >
                                {active ? "取消编辑" : "编辑"}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (active) clearForm();
                                  onDelete(group.groupKey);
                                }}
                                className="rounded px-1.5 py-0.5 text-[11px] text-red-500 hover:bg-red-500/10"
                              >
                                解除
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(group.groupKey)}
                                title="确认为同一板块：升级为独立的自定义板块，原板块继续保留"
                                className="rounded px-1.5 py-0.5 text-[11px] text-inkMuted hover:bg-line hover:text-ink"
                              >
                                永久合并
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      {confirmKey === group.groupKey ? (
                        <div className="mt-1 flex items-center justify-between gap-2 rounded bg-amber-500/10 px-1.5 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                          <span>永久合并后不可解除，仅可改名</span>
                          <span className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setConfirmKey(null)}
                              className="rounded px-1 py-0.5 hover:bg-amber-500/15"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmKey(null);
                                if (active) clearForm();
                                onMakePermanent(group.groupKey);
                              }}
                              className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium"
                            >
                              确认
                            </button>
                          </span>
                        </div>
                      ) : null}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {group.boardKeys.map((key) =>
                          group.permanent ? (
                            <span
                              key={key}
                              className="flex items-center gap-1 rounded bg-line/50 px-1.5 py-0.5 text-[11px] text-inkMuted"
                            >
                              <span className="max-w-[150px] truncate">
                                {boardLabels[key] ?? key}
                              </span>
                            </span>
                          ) : (
                            <button
                              key={key}
                              type="button"
                              onClick={() => removeMember(group, key)}
                              title="点击移出该子板块（剩不足 2 个时整组自动解除）"
                              className="flex items-center gap-1 rounded bg-line/60 px-1.5 py-0.5 text-[11px] text-inkMuted hover:bg-red-500/10 hover:text-red-500"
                            >
                              <span className="max-w-[150px] truncate">
                                {boardLabels[key] ?? key}
                              </span>
                              <span aria-hidden>×</span>
                            </button>
                          )
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/* 右栏：搜索 + 按月分组的板块（每组三列） */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden px-3 py-2">
            <div className="flex shrink-0 items-center gap-2">
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索板块名"
                className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
              />
              <span className="shrink-0 text-xs text-inkDim">
                {editingPermanent ? "成员已锁定" : `已选 ${picked.length}`}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto rounded border border-line/60 [&>section]:border-t [&>section]:border-line/40 [&>section:first-of-type]:border-t-0">
              {monthGroups.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-inkDim">
                  没有匹配的板块
                </p>
              ) : null}
              {monthGroups.map(([month, items]) => (
                <section key={month} className="p-1.5">
                  <div className="sticky top-0 z-10 -mx-1.5 mb-1 bg-surface px-1.5 py-1">
                    <SectionTitle
                      title={`${month.slice(0, 4)} 年 ${Number(month.slice(5, 7)) || ""} 月`}
                      badge={`${items.length} 个`}
                    />
                  </div>
                  <div
                    className="gap-1"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                    }}
                  >
                    {items.map((item) => {
                      const active = picked.includes(item.boardKey);
                      return (
                        <button
                          key={item.boardKey}
                          type="button"
                          onClick={() => toggle(item.boardKey)}
                          aria-pressed={active}
                          title={`${item.label}｜今日 ${item.latestCount} 家`}
                          className={`flex h-12 flex-col justify-center gap-0.5 rounded border px-2 py-1 text-left transition-colors ${
                            active
                              ? "border-accent/50 bg-accent/10 text-accent"
                              : "border-line/60 text-inkMuted hover:bg-line/40 hover:text-ink"
                          }`}
                        >
                          <span className="w-full truncate text-[13px] font-medium">
                            {item.name}
                          </span>
                          <span
                            className={`w-full truncate text-[11px] ${
                              active ? "text-accent/80" : "text-inkDim"
                            }`}
                          >
                            {item.startDate.slice(5)} · 今日 {item.latestCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
            <p className="shrink-0 text-[11px] text-inkDim">
              成员按股票去重、入池日取最早，家数 / 最高板 / 阶段按合并后重算；已属于其它合并组的板块不出现在这里。永久合并后成为独立的自定义板块（原板块照常保留），不可解除、只能改名。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
