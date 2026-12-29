"use client";

import { useMemo, useState } from "react";
import { normalizeThscodeInput } from "@/lib/stock-code";
import type { StockOption } from "@/lib/tracked-boards";
import type { TrackedBoard, TrackedBoardStock } from "@/lib/types";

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
  board: TrackedBoard;
  activeStocks: TrackedBoardStock[];
  removedStocks: TrackedBoardStock[];
  stockOptions: StockOption[];
  /** 本地降级模式不回补历史行情，不展示补齐状态 */
  backfillEnabled?: boolean;
  onClose: () => void;
  onAddStock: (input: {
    thscode: string;
    name: string;
    ticker: string;
  }) => Promise<string | null>;
  onRemoveStock: (thscode: string) => Promise<string | null>;
  onRestoreStock: (thscode: string) => Promise<string | null>;
  onRenameBoard: (name: string) => Promise<string | null>;
};

/** 调整股票弹窗：手动添加 / 移除 / 恢复，承载跟踪板块内的正式股票维护能力 */
export function TrackedBoardStocksDialog({
  board,
  activeStocks,
  removedStocks,
  stockOptions,
  backfillEnabled = true,
  onClose,
  onAddStock,
  onRemoveStock,
  onRestoreStock,
  onRenameBoard,
}: Props) {
  const [keyword, setKeyword] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(board.name);

  const activeCodes = useMemo(
    () => new Set(activeStocks.map((stock) => stock.thscode)),
    [activeStocks]
  );
  const removedCodes = useMemo(
    () => new Set(removedStocks.map((stock) => stock.thscode)),
    [removedStocks]
  );

  const autoCount = activeStocks.filter((stock) => stock.source === "auto").length;
  const manualCount = activeStocks.filter((stock) => stock.source === "manual").length;

  const stockMatches = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    if (!text) return [];
    return stockOptions
      .filter(
        (option) =>
          option.name.toLowerCase().includes(text) ||
          option.ticker.toLowerCase().includes(text) ||
          option.thscode.toLowerCase().includes(text)
      )
      .slice(0, 10);
  }, [keyword, stockOptions]);

  const parsedCode = normalizeThscodeInput(codeInput);
  const codeActive = Boolean(parsedCode && activeCodes.has(parsedCode));

  const handleAdd = async (input: {
    thscode: string;
    name: string;
    ticker: string;
  }) => {
    setError(null);
    setBusyCode(input.thscode);
    try {
      const message = await onAddStock(input);
      if (message) setError(message);
      return !message;
    } finally {
      setBusyCode(null);
    }
  };

  const addFromOption = async (option: StockOption) => {
    if (activeCodes.has(option.thscode)) return;
    const ok = await handleAdd({
      thscode: option.thscode,
      name: option.name,
      ticker: option.ticker,
    });
    if (ok) setKeyword("");
  };

  const addByCode = async () => {
    if (!parsedCode || codeActive) return;
    setError(null);
    const ticker = parsedCode.split(".")[0];
    const known = stockOptions.find((option) => option.thscode === parsedCode);
    if (known) {
      const ok = await handleAdd({
        thscode: parsedCode,
        name: known.name,
        ticker: known.ticker,
      });
      if (ok) setCodeInput("");
      return;
    }
    let name = ticker;
    let resolvedTicker = ticker;
    try {
      const response = await fetch("/api/workbench/tracked/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ thscode: parsedCode }),
      });
      const json = (await response.json()) as {
        ok?: boolean;
        name?: string;
        ticker?: string;
      };
      if (response.ok && json.ok) {
        resolvedTicker = json.ticker || ticker;
        name = json.name || ticker;
      }
    } catch {
      // 名称解析失败时回退代码
    }
    const ok = await handleAdd({
      thscode: parsedCode,
      name,
      ticker: resolvedTicker,
    });
    if (ok) setCodeInput("");
  };

  const handleRemove = async (thscode: string) => {
    setError(null);
    setBusyCode(thscode);
    try {
      const message = await onRemoveStock(thscode);
      if (message) setError(message);
    } finally {
      setBusyCode(null);
    }
  };

  const handleRestore = async (thscode: string) => {
    setError(null);
    setBusyCode(thscode);
    try {
      const message = await onRestoreStock(thscode);
      if (message) setError(message);
    } finally {
      setBusyCode(null);
    }
  };

  const saveName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed || trimmed === board.name) {
      setEditingName(false);
      setNameInput(board.name);
      return;
    }
    setError(null);
    const message = await onRenameBoard(trimmed);
    if (message) {
      setError(message);
      return;
    }
    setEditingName(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/60 px-3 py-6"
      onClick={onClose}
    >
      <div
        className="flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-line bg-canvas shadow-2xl"
        role="dialog"
        aria-label="调整股票"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line bg-surface px-3 py-2">
          <div className="min-w-0">
            {editingName ? (
              <div className="flex items-center gap-1.5">
                <input
                  value={nameInput}
                  onChange={(event) => setNameInput(event.target.value)}
                  className="w-48 rounded border border-line bg-surface px-2 py-1 text-sm text-ink outline-none focus:border-accent/60"
                />
                <button
                  type="button"
                  onClick={() => void saveName()}
                  className="rounded bg-accent px-2 py-1 text-xs font-medium text-onAccent"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingName(false);
                    setNameInput(board.name);
                  }}
                  className="rounded px-2 py-1 text-xs text-inkMuted hover:bg-line"
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-medium text-ink">{board.name}</p>
                <button
                  type="button"
                  onClick={() => {
                    setNameInput(board.name);
                    setEditingName(true);
                  }}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/10"
                >
                  改名
                </button>
              </div>
            )}
            <p className="mt-0.5 text-xs text-inkDim">
              来源：板块发现 · {board.sourceName} · 自动 {autoCount} · 手动 {manualCount} · 已移除{" "}
              {removedStocks.length}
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

        {error ? (
          <div className="shrink-0 border-b border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        ) : null}

        <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] gap-2 overflow-hidden p-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)]">
          {/* 左栏：当前生效 + 已移除 */}
          <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
              <SectionTitle title="当前股票" badge={`${activeStocks.length} 只`} />
              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-line/60">
                {activeStocks.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-inkDim">
                    暂无生效股票
                  </p>
                ) : (
                  activeStocks.map((stock) => (
                    <div
                      key={stock.thscode}
                      className="flex items-center justify-between gap-2 border-b border-line/40 px-2 py-1.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-ink">
                            {stock.name}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1 py-0.5 text-[10px] leading-none ${
                              stock.source === "manual"
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                : "bg-line/70 text-inkMuted"
                            }`}
                          >
                            {stock.source === "manual" ? "手动" : "自动"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-inkDim">
                          {stock.ticker || stock.thscode} · 入池 {stock.joinedDate}
                          {backfillEnabled && stock.source === "manual" ? (
                            <span className="ml-1">
                              ·{" "}
                              {stock.historyBackfilledAt
                                ? `历史行情已补齐${stock.historyStartDate ? `（${stock.historyStartDate} 起）` : ""}`
                                : "历史行情补齐中"}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyCode === stock.thscode}
                        onClick={() => void handleRemove(stock.thscode)}
                        className="shrink-0 rounded border border-line px-2 py-0.5 text-[11px] text-inkMuted hover:border-red-500/40 hover:text-red-500 disabled:opacity-40"
                      >
                        移除
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="flex max-h-[40%] min-h-0 flex-col gap-1 overflow-hidden">
              <SectionTitle title="已移除" badge={`${removedStocks.length} 只`} />
              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-line/60">
                {removedStocks.length === 0 ? (
                  <p className="px-2 py-4 text-center text-xs text-inkDim">
                    暂无已移除股票
                  </p>
                ) : (
                  removedStocks.map((stock) => (
                    <div
                      key={stock.thscode}
                      className="flex items-center justify-between gap-2 border-b border-line/40 px-2 py-1.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-inkMuted">
                            {stock.name}
                          </span>
                          <span className="shrink-0 rounded bg-line/70 px-1 py-0.5 text-[10px] leading-none text-inkMuted">
                            {stock.source === "manual" ? "手动" : "自动"}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-inkDim">
                          {stock.ticker || stock.thscode} · 入池 {stock.joinedDate}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyCode === stock.thscode}
                        onClick={() => void handleRestore(stock.thscode)}
                        className="shrink-0 rounded border border-line px-2 py-0.5 text-[11px] text-accent hover:bg-accent/10 disabled:opacity-40"
                      >
                        恢复
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 右栏：添加股票 */}
          <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden rounded border border-line/60 bg-surface/40 p-2">
            <SectionTitle title="添加股票" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索系统已知股票（名称 / 代码）"
              className="shrink-0 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
            />
            {keyword.trim() ? (
              <div className="min-h-0 flex-1 overflow-y-auto rounded border border-line/60">
                {stockMatches.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-inkDim">
                    没有匹配的股票，可按下方代码添加
                  </p>
                ) : (
                  stockMatches.map((option) => {
                    const active = activeCodes.has(option.thscode);
                    const removed = removedCodes.has(option.thscode);
                    return (
                      <button
                        key={option.thscode}
                        type="button"
                        disabled={active || busyCode === option.thscode}
                        onClick={() => void addFromOption(option)}
                        className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs text-inkMuted hover:bg-line/40 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="min-w-0 truncate">
                          {option.name} · {option.ticker}
                        </span>
                        <span className="shrink-0 text-[10px] text-inkDim">
                          {active ? "已生效" : removed ? "已移除 · 添加为手动" : "添加"}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <p className="text-[11px] text-inkDim">
                搜索系统已知股票，或直接输入 6 位代码 / 带后缀代码添加任意 A 股。
              </p>
            )}

            <div className="mt-auto flex shrink-0 flex-col gap-1">
              <div className="flex items-center gap-1">
                <input
                  value={codeInput}
                  onChange={(event) => setCodeInput(event.target.value)}
                  placeholder="按代码添加，如 600000 / 600000.SH"
                  className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
                />
                <button
                  type="button"
                  onClick={() => void addByCode()}
                  disabled={!parsedCode || codeActive || busyCode !== null}
                  className="shrink-0 rounded bg-accent px-2.5 py-1.5 text-xs font-medium text-onAccent disabled:cursor-not-allowed disabled:opacity-40"
                >
                  添加
                </button>
              </div>
              <p className="text-[11px] text-inkDim">
                {codeActive
                  ? "该股票已在跟踪中"
                  : "手动添加后自动回补历史行情：从板块启动日起找首个涨停日开始补齐到最新交易日；查不到最近行情时名称记为「未知」。"}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
