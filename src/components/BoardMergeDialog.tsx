"use client";

import { useMemo, useState } from "react";
import type {
  BoardMergeGroup,
  CustomBoardStockRecord,
  ManualStockInput,
  StockOption,
  UserCustomBoard,
} from "@/lib/board-merge";
import { normalizeThscodeInput } from "@/lib/stock-code";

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
  /** 临时合并组（普通合并 = 视图透视） */
  merges: BoardMergeGroup[];
  /** 独立的自定义板块（永久合并产物） */
  customBoards: UserCustomBoard[];
  /** 自定义板块自己的股票池（用于回显手动股票） */
  customBoardStocks: CustomBoardStockRecord[];
  /** 可搜索的已有跟踪股票（名称/代码/最早入池日） */
  stockOptions: StockOption[];
  /** 当前快照最新交易日，按代码手动加股票时作为入池日 */
  latestTradeDate: string;
  /** 全部板块（含已合并的，靠 groupKey 区分） */
  candidates: MergeCandidate[];
  /** boardKey -> 展示名，用于展示组内成员 */
  boardLabels: Record<string, string>;
  onClose: () => void;
  /** boardKeys 少于 2 个且带 replaceGroupKey 时表示解除该组 */
  onSubmit: (input: { name: string; boardKeys: string[]; replaceGroupKey?: string }) => void;
  onDelete: (groupKey: string) => void;
  /** 永久合并：升级为独立的自定义板块（不可解除、可编辑成员/名称/手动股票） */
  onMakePermanent: (groupKey: string) => void;
  /** 保存自定义板块：名称 + 成员 + 手动股票集合 */
  onUpdateCustomBoard: (input: {
    id: string;
    name: string;
    memberBoardKeys: string[];
    manualStocks: ManualStockInput[];
  }) => void;
};

/**
 * 用户级板块合并入口（左右两栏）：
 * - 左栏：新建/编辑区 + 临时合并组 + 自定义板块
 * - 右栏：搜索板块并勾选
 */
export function BoardMergeDialog({
  merges,
  customBoards,
  customBoardStocks,
  stockOptions,
  latestTradeDate,
  candidates,
  boardLabels,
  onClose,
  onSubmit,
  onDelete,
  onMakePermanent,
  onUpdateCustomBoard,
}: Props) {
  const [keyword, setKeyword] = useState("");
  /** 新建草稿（顶部「新建合并」），与行内编辑草稿互不影响 */
  const [newPicked, setNewPicked] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  /** 行内编辑草稿（仅 editingKey / editingCustomId 存在时生效） */
  const [editPicked, setEditPicked] = useState<string[]>([]);
  const [editName, setEditName] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [manualStocks, setManualStocks] = useState<ManualStockInput[]>([]);
  const [stockKeyword, setStockKeyword] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [codeName, setCodeName] = useState("");
  /** 待二次确认「永久合并」的组 */
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  const editingCustom = editingCustomId
    ? customBoards.find((item) => item.id === editingCustomId)
    : undefined;
  const isEditing = Boolean(editingKey || editingCustom);
  /** 右栏以当前生效的草稿为准：编辑时改行内编辑草稿，否则改新建草稿 */
  const activePicked = isEditing ? editPicked : newPicked;

  const candidateByKey = useMemo(() => {
    const map = new Map<string, MergeCandidate>();
    for (const item of candidates) map.set(item.boardKey, item);
    return map;
  }, [candidates]);

  const visible = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return candidates.filter((item) => {
      // 编辑自定义板块时可加任意系统板块；临时合并仍排除其他合并组占用的板块
      if (!editingCustom && item.groupKey && item.groupKey !== editingKey) return false;
      return text ? item.label.toLowerCase().includes(text) : true;
    });
  }, [candidates, keyword, editingKey, editingCustom]);

  /** 右栏按月份分组：同一月份一行四个板块，月份倒序 */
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

  /** 当前编辑自定义板块里由成员板块自动带来的股票代码（不可再手动重复添加） */
  const memberStockCodes = useMemo(() => {
    const codes = new Set<string>();
    if (!editingCustom) return codes;
    for (const stock of customBoardStocks) {
      if (stock.boardKey === editingCustom.boardKey && stock.source === "member") {
        codes.add(stock.thscode);
      }
    }
    return codes;
  }, [customBoardStocks, editingCustom]);

  const stockMatches = useMemo(() => {
    const text = stockKeyword.trim().toLowerCase();
    if (!text || !editingCustom) return [];
    return stockOptions
      .filter(
        (option) =>
          option.name.toLowerCase().includes(text) ||
          option.ticker.toLowerCase().includes(text) ||
          option.thscode.toLowerCase().includes(text)
      )
      .slice(0, 8);
  }, [editingCustom, stockKeyword, stockOptions]);

  const parsedCode = normalizeThscodeInput(codeInput);
  const codeDisabled =
    !parsedCode ||
    memberStockCodes.has(parsedCode) ||
    manualStocks.some((stock) => stock.thscode === parsedCode);

  const labelOf = (boardKey: string) =>
    candidateByKey.get(boardKey)?.label ?? boardLabels[boardKey] ?? boardKey;

  const buildToggle = (boardKey: string) => (prev: string[]) =>
    prev.includes(boardKey)
      ? prev.filter((key) => key !== boardKey)
      : [...prev, boardKey];

  const toggleNew = (boardKey: string) => setNewPicked(buildToggle(boardKey));
  const toggleEdit = (boardKey: string) => setEditPicked(buildToggle(boardKey));
  /** 右栏勾选：编辑中改编辑草稿，否则改新建草稿 */
  const toggleActive = (boardKey: string) =>
    isEditing ? toggleEdit(boardKey) : toggleNew(boardKey);

  const startEdit = (group: BoardMergeGroup) => {
    setEditingKey(group.groupKey);
    setEditingCustomId(null);
    setEditPicked([...group.boardKeys]);
    setEditName(group.name);
    setManualStocks([]);
    setStockKeyword("");
    setCodeInput("");
    setCodeName("");
    setKeyword("");
    setConfirmKey(null);
  };

  const startEditCustom = (board: UserCustomBoard) => {
    setEditingKey(null);
    setEditingCustomId(board.id);
    setEditPicked([...board.memberBoardKeys]);
    setEditName(board.name);
    setManualStocks(
      customBoardStocks
        .filter(
          (stock) => stock.boardKey === board.boardKey && stock.source === "manual"
        )
        .map((stock) => ({
          thscode: stock.thscode,
          name: stock.name,
          ticker: stock.ticker,
          joinedDate: stock.joinedDate,
        }))
    );
    setStockKeyword("");
    setCodeInput("");
    setCodeName("");
    setKeyword("");
    setConfirmKey(null);
  };

  /** 取消行内编辑：清空编辑草稿，保留顶部新建草稿 */
  const cancelEdit = () => {
    setEditingKey(null);
    setEditingCustomId(null);
    setEditPicked([]);
    setEditName("");
    setManualStocks([]);
    setStockKeyword("");
    setCodeInput("");
    setCodeName("");
    setKeyword("");
    setConfirmKey(null);
  };

  /** 组名与现有板块/其他自定义板块重名时给软提示（不阻断保存） */
  const duplicateNameFor = (value: string, excludeCustomId: string | null) => {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const hit = candidates.find((item) => item.name === trimmed);
    if (hit) return hit.name;
    const customHit = customBoards.find(
      (board) => board.id !== excludeCustomId && board.name === trimmed
    );
    return customHit ? customHit.name : null;
  };
  const duplicateNewName = duplicateNameFor(newName, null);
  const duplicateEditName = duplicateNameFor(editName, editingCustomId);

  const addManualStock = (item: ManualStockInput) => {
    if (memberStockCodes.has(item.thscode)) return;
    setManualStocks((prev) =>
      prev.some((stock) => stock.thscode === item.thscode) ? prev : [...prev, item]
    );
  };

  const addFromOption = (option: StockOption) => {
    addManualStock({
      thscode: option.thscode,
      name: option.name,
      ticker: option.ticker,
      joinedDate: option.joinedDate,
    });
    setStockKeyword("");
  };

  const addByCode = () => {
    if (codeDisabled || !parsedCode) return;
    const known = stockOptions.find((option) => option.thscode === parsedCode);
    const ticker = parsedCode.split(".")[0];
    addManualStock({
      thscode: parsedCode,
      name: codeName.trim() || known?.name || ticker,
      ticker: known?.ticker || ticker,
      joinedDate:
        known?.joinedDate ||
        latestTradeDate ||
        new Date().toISOString().slice(0, 10),
    });
    setCodeInput("");
    setCodeName("");
  };

  const removeManualStock = (thscode: string) => {
    setManualStocks((prev) => prev.filter((stock) => stock.thscode !== thscode));
  };

  const canSubmitNew = newPicked.length >= 2;
  const canSubmitEdit = editPicked.length >= 2;

  const submitNew = () => {
    if (!canSubmitNew) return;
    onSubmit({ name: newName, boardKeys: newPicked });
    onClose();
  };

  const submitEdit = () => {
    if (!canSubmitEdit) return;
    if (editingCustom) {
      onUpdateCustomBoard({
        id: editingCustom.id,
        name: editName,
        memberBoardKeys: editPicked,
        manualStocks,
      });
    } else if (editingKey) {
      onSubmit({
        name: editName,
        boardKeys: editPicked,
        replaceGroupKey: editingKey,
      });
    }
    onClose();
  };

  /** 可编辑的已选成员 chips（新建表单与行内编辑共用，操作各自的草稿） */
  const renderEditablePicked = (list: string[], onToggle: (boardKey: string) => void) => (
    <div className="max-h-20 overflow-y-auto">
      {list.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {list.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onToggle(key)}
              title="点击移出"
              className="flex items-center gap-1 rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/15"
            >
              <span className="max-w-[130px] truncate">{labelOf(key)}</span>
              <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-inkDim">右侧勾选板块后显示在这里</p>
      )}
    </div>
  );

  /** 自定义板块行内编辑的手动股票区 */
  const renderManualStocksEditor = () => (
    <div className="flex flex-col gap-1 rounded border border-line/60 bg-surface/60 px-2 py-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-inkMuted">
          额外股票（手动）
        </span>
        <span className="text-[10px] text-inkDim">{manualStocks.length} 只</span>
      </div>
      {manualStocks.length > 0 ? (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
          {manualStocks.map((stock) => (
            <button
              key={stock.thscode}
              type="button"
              onClick={() => removeManualStock(stock.thscode)}
              title="点击移除手动股票"
              className="flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
            >
              <span className="max-w-[120px] truncate">
                {stock.name} · {stock.ticker}
              </span>
              <span className="rounded bg-amber-500/15 px-1 text-[10px]">
                手动
              </span>
              <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-inkDim">
          成员板块股票会自动跟踪；这里可额外手动添加股票
        </p>
      )}
      <input
        value={stockKeyword}
        onChange={(event) => setStockKeyword(event.target.value)}
        placeholder="搜索已有跟踪股票（名称 / 代码）添加额外股票"
        className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
      />
      {stockKeyword.trim() ? (
        <div className="max-h-24 overflow-y-auto rounded border border-line/60">
          {stockMatches.length === 0 ? (
            <p className="px-2 py-1.5 text-[11px] text-inkDim">
              没有匹配的股票，可按下方代码添加
            </p>
          ) : (
            stockMatches.map((option) => {
              const alreadyMember = memberStockCodes.has(option.thscode);
              const alreadyManual = manualStocks.some(
                (stock) => stock.thscode === option.thscode
              );
              const disabled = alreadyMember || alreadyManual;
              return (
                <button
                  key={option.thscode}
                  type="button"
                  disabled={disabled}
                  onClick={() => addFromOption(option)}
                  className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-[11px] text-inkMuted hover:bg-line/40 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="min-w-0 truncate">
                    {option.name} · {option.ticker}
                  </span>
                  <span className="shrink-0 text-[10px] text-inkDim">
                    {alreadyMember
                      ? "已在成员板块"
                      : alreadyManual
                        ? "已添加"
                        : option.joinedDate.slice(5)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      ) : null}
      <div className="flex items-center gap-1">
        <input
          value={codeInput}
          onChange={(event) => setCodeInput(event.target.value)}
          placeholder="按代码添加，如 600000 / 600000.SH"
          className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
        />
        <input
          value={codeName}
          onChange={(event) => setCodeName(event.target.value)}
          placeholder="名称(可选)"
          className="w-24 shrink-0 rounded border border-line bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={addByCode}
          disabled={codeDisabled}
          className="shrink-0 rounded border border-line px-2 py-1 text-[11px] text-inkMuted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          添加
        </button>
      </div>
    </div>
  );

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
              基于你跟踪的板块合并：临时合并只影响你自己的视图；自定义板块（永久合并）独立存在，自动跟踪成员板块股票池，也可手动添加股票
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
          {/* 左栏：顶部固定为新建合并，下半为已合并组与自定义板块（行内编辑） */}
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-line/60 sm:border-b-0 sm:border-r">
            <div className="shrink-0 border-b border-line/60 px-3 py-2">
              <div
                className={`flex flex-col gap-1.5 rounded border px-2 py-1.5 ${
                  isEditing
                    ? "border-line/60 bg-surface/60"
                    : "border-accent/40 bg-accent/5"
                }`}
              >
              <SectionTitle title="新建临时合并板块" />
              <div className="flex items-center gap-2">
                <label
                  htmlFor="merge-name"
                  className="shrink-0 text-xs text-inkMuted"
                >
                  名称
                </label>
                <input
                  id="merge-name"
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder="留空则取组内最早板块名"
                  className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
                />
              </div>
              {duplicateNewName ? (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  与已有板块「{duplicateNewName}」重名，建议换个名字便于区分（仍可保存）
                </p>
              ) : null}
              {renderEditablePicked(newPicked, toggleNew)}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-inkDim">
                  共 {newPicked.length} 个，至少 2 个
                </span>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={submitNew}
                    disabled={!canSubmitNew}
                    className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    保存合并
                  </button>
                </div>
              </div>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2">
              <div className="shrink-0">
                <SectionTitle title="临时合并板块" badge={`${merges.length} 组`} />
                <p className="mt-1 text-[11px] text-inkDim">
                  点击一行进入编辑；点「创建自定义板块」可将其转为独立板块，之后不可解除
                </p>
              </div>
              {merges.length === 0 ? (
                <p className="rounded border border-dashed border-line px-2 py-3 text-center text-xs text-inkDim">
                  还没有合并组，在右侧选 2 个以上跟踪板块新建
                </p>
              ) : (
                <ul className="flex shrink-0 flex-col gap-1">
                  {merges.map((group) => {
                    const active = editingKey === group.groupKey;
                    return (
                      <li
                        key={group.groupKey}
                        onClick={(event) => {
                          if (active) return;
                          if ((event.target as HTMLElement).closest("button")) return;
                          startEdit(group);
                        }}
                        className={`shrink-0 rounded border px-2 py-1 ${
                          active
                            ? "border-accent/40 bg-accent/5"
                            : "cursor-pointer border-line/60 bg-surface/60 hover:border-accent/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="flex min-w-0 items-center gap-1 text-sm font-medium text-ink">
                            <span className="min-w-0 truncate">{group.name}</span>
                          </p>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => (active ? cancelEdit() : startEdit(group))}
                              className="rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                            >
                              {active ? "取消编辑" : "编辑"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(group.groupKey)}
                              title="确认为同一板块：升级为独立的自定义板块，原板块继续保留"
                              className="rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                            >
                              创建自定义板块
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (active) cancelEdit();
                                onDelete(group.groupKey);
                              }}
                              className="rounded px-1.5 py-0.5 text-[11px] text-red-500 hover:bg-red-500/10"
                            >
                              解除
                            </button>
                          </div>
                        </div>
                        {confirmKey === group.groupKey ? (
                          <div className="mt-1 flex items-center justify-between gap-2 rounded bg-amber-500/10 px-1.5 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                            <span>转为自定义板块后独立存在，不可解除（之后可编辑成员/名称）</span>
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
                                  if (active) cancelEdit();
                                  onMakePermanent(group.groupKey);
                                }}
                                className="rounded bg-amber-500/20 px-1.5 py-0.5 font-medium"
                              >
                                确认
                              </button>
                            </span>
                          </div>
                        ) : null}
                        {active ? (
                          <div className="mt-1.5 flex flex-col gap-1.5 border-t border-line/50 pt-1.5">
                            <div className="flex items-center gap-2">
                              <label
                                htmlFor={`edit-group-name-${group.groupKey}`}
                                className="shrink-0 text-xs text-inkMuted"
                              >
                                名称
                              </label>
                              <input
                                id={`edit-group-name-${group.groupKey}`}
                                value={editName}
                                onChange={(event) => setEditName(event.target.value)}
                                placeholder="留空则取组内最早板块名"
                                className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-sm text-ink outline-none focus:border-accent/60"
                              />
                            </div>
                            {duplicateEditName ? (
                              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                                与已有板块「{duplicateEditName}」重名，建议换个名字便于区分（仍可保存）
                              </p>
                            ) : null}
                            {renderEditablePicked(editPicked, toggleEdit)}
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-inkDim">
                                共 {editPicked.length} 个，至少 2 个
                              </span>
                              <button
                                type="button"
                                onClick={submitEdit}
                                disabled={!canSubmitEdit}
                                className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                保存修改
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {group.boardKeys.map((key) => (
                              <span
                                key={key}
                                className="flex items-center gap-1 rounded bg-line/50 px-1.5 py-0.5 text-[11px] text-inkMuted"
                              >
                                <span className="max-w-[150px] truncate">
                                  {boardLabels[key] ?? key}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="shrink-0">
                <SectionTitle
                  title="自定义板块"
                  badge={`${customBoards.length} 块`}
                />
                <p className="mt-1 text-[11px] text-inkDim">
                  点击一行进入编辑；独立数据板块，不可解除，可编辑成员（追加/移出）与额外股票
                </p>
              </div>
              {customBoards.length === 0 ? (
                <p className="rounded border border-dashed border-line px-2 py-3 text-center text-xs text-inkDim">
                  在临时合并板块上点「创建自定义板块」可转为独立板块
                </p>
              ) : (
                <ul className="flex shrink-0 flex-col gap-1">
                  {customBoards.map((board) => {
                    const active = editingCustomId === board.id;
                    const manualCount = customBoardStocks.filter(
                      (stock) =>
                        stock.boardKey === board.boardKey && stock.source === "manual"
                    ).length;
                    return (
                      <li
                        key={board.id}
                        onClick={(event) => {
                          if (active) return;
                          if ((event.target as HTMLElement).closest("button")) return;
                          startEditCustom(board);
                        }}
                        className={`shrink-0 rounded border px-2 py-1 ${
                          active
                            ? "border-accent/40 bg-accent/5"
                            : "cursor-pointer border-line/60 bg-surface/60 hover:border-accent/30"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="flex min-w-0 items-center gap-1 text-sm font-medium text-ink">
                            <span className="min-w-0 truncate">{board.name}</span>
                            <span className="shrink-0 rounded bg-accent/10 px-1 text-[10px] font-normal text-accent">
                              自定义
                            </span>
                          </p>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                active ? cancelEdit() : startEditCustom(board)
                              }
                              className="rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                            >
                              {active ? "取消编辑" : "编辑"}
                            </button>
                          </div>
                        </div>
                        {active ? (
                          <div className="mt-1.5 flex flex-col gap-1.5 border-t border-line/50 pt-1.5">
                            <div className="flex items-center gap-2">
                              <label
                                htmlFor={`edit-custom-name-${board.id}`}
                                className="shrink-0 text-xs text-inkMuted"
                              >
                                名称
                              </label>
                              <input
                                id={`edit-custom-name-${board.id}`}
                                value={editName}
                                onChange={(event) => setEditName(event.target.value)}
                                placeholder="留空则取组内最早板块名"
                                className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-sm text-ink outline-none focus:border-accent/60"
                              />
                            </div>
                            {duplicateEditName ? (
                              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                                与已有板块「{duplicateEditName}」重名，建议换个名字便于区分（仍可保存）
                              </p>
                            ) : null}
                            {renderEditablePicked(editPicked, toggleEdit)}
                            {renderManualStocksEditor()}
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-inkDim">
                                共 {editPicked.length} 个，至少 2 个
                              </span>
                              <button
                                type="button"
                                onClick={submitEdit}
                                disabled={!canSubmitEdit}
                                className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                保存修改
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {board.memberBoardKeys.map((key) => (
                              <span
                                key={key}
                                className="flex items-center gap-1 rounded bg-line/50 px-1.5 py-0.5 text-[11px] text-inkMuted"
                              >
                                <span className="max-w-[150px] truncate">
                                  {boardLabels[key] ?? key}
                                </span>
                              </span>
                            ))}
                            {manualCount > 0 ? (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                                手动 +{manualCount}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* 右栏：搜索 + 按月分组的板块（每组四列） */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden px-3 py-2">
            <div className="flex shrink-0 items-center gap-2">
              <input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="搜索跟踪板块名"
                className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
              />
              <span className="shrink-0 text-xs text-inkDim">
                已选 {activePicked.length}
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
                      const active = activePicked.includes(item.boardKey);
                      return (
                        <button
                          key={item.boardKey}
                          type="button"
                          onClick={() => toggleActive(item.boardKey)}
                          aria-pressed={active}
                          title={`${item.label}｜跟踪 ${item.latestCount} 只`}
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
                            {item.startDate.slice(5)} · 股票 {item.latestCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
            <p className="shrink-0 text-[11px] text-inkDim">
              临时合并是视图透视，只影响你自己；自定义板块（永久合并）独立存在（原跟踪板块照常保留），不可解除，可追加/移出成员，成员股票自动跟踪，也可手动添加额外股票。已属于其它临时合并板块的板块不出现在这里。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}