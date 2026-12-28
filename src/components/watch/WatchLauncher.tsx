"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DEFAULT_BOARD_ALIAS,
  DEFAULT_STOCK_ALIAS,
  WATCH_POLL_INTERVAL_MS,
  WATCH_STORAGE_KEY,
  type SavedWatchTarget,
  type WatchOption,
  type WatchSession,
} from "@/lib/watch/watch";
import { WatchWidget } from "@/components/watch/WatchWidget";

type DocumentPictureInPicture = {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
};
type WindowWithPip = Window & {
  documentPictureInPicture?: DocumentPictureInPicture;
};

function optionKey(option: { boardKey: string; thscode: string }): string {
  return `${option.boardKey}|${option.thscode}`;
}

function readSavedTarget(): SavedWatchTarget | null {
  try {
    const raw = window.localStorage.getItem(WATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedWatchTarget>;
    if (
      typeof parsed.thscode !== "string" ||
      typeof parsed.boardKey !== "string"
    ) {
      return null;
    }
    return {
      thscode: parsed.thscode,
      boardKey: parsed.boardKey,
      stockAlias:
        typeof parsed.stockAlias === "string" && parsed.stockAlias
          ? parsed.stockAlias
          : DEFAULT_STOCK_ALIAS,
      boardAlias:
        typeof parsed.boardAlias === "string" && parsed.boardAlias
          ? parsed.boardAlias
          : DEFAULT_BOARD_ALIAS,
    };
  } catch {
    return null;
  }
}

export function WatchLauncher({ options }: { options: WatchOption[] }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stockAlias, setStockAlias] = useState(DEFAULT_STOCK_ALIAS);
  const [boardAlias, setBoardAlias] = useState(DEFAULT_BOARD_ALIAS);
  const [error, setError] = useState<string | null>(null);
  const [pipOpen, setPipOpen] = useState(false);
  const pipWindowRef = useRef<Window | null>(null);
  const pipRootRef = useRef<Root | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setError(null);
    const saved = readSavedTarget();
    const matched = saved
      ? options.find(
          (option) =>
            option.thscode === saved.thscode && option.boardKey === saved.boardKey
        )
      : undefined;
    if (saved && matched) {
      setSelectedKey(optionKey(matched));
      setStockAlias(saved.stockAlias);
      setBoardAlias(saved.boardAlias);
    } else {
      setSelectedKey(null);
      setStockAlias(DEFAULT_STOCK_ALIAS);
      setBoardAlias(DEFAULT_BOARD_ALIAS);
    }
  }, [open, options]);

  useEffect(() => {
    return () => {
      const win = pipWindowRef.current;
      const root = pipRootRef.current;
      pipWindowRef.current = null;
      pipRootRef.current = null;
      if (root) {
        try {
          root.unmount();
        } catch {
          // 已卸载时忽略
        }
      }
      if (win && !win.closed) {
        try {
          win.close();
        } catch {
          // 关闭失败时忽略
        }
      }
    };
  }, []);

  const filteredOptions = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return options;
    return options.filter((option) =>
      [option.stockName, option.thscode, option.ticker, option.boardLabel].some(
        (field) => field.toLowerCase().includes(keyword)
      )
    );
  }, [options, search]);

  const selectedOption = useMemo(
    () => options.find((option) => optionKey(option) === selectedKey) ?? null,
    [options, selectedKey]
  );

  const pipSupported =
    typeof window !== "undefined" &&
    Boolean((window as WindowWithPip).documentPictureInPicture);

  const handleSelect = (option: WatchOption) => {
    setSelectedKey(optionKey(option));
    const saved = readSavedTarget();
    if (
      saved &&
      saved.thscode === option.thscode &&
      saved.boardKey === option.boardKey
    ) {
      setStockAlias(saved.stockAlias);
      setBoardAlias(saved.boardAlias);
    } else {
      setStockAlias(DEFAULT_STOCK_ALIAS);
      setBoardAlias(DEFAULT_BOARD_ALIAS);
    }
  };

  const handleConfirm = () => {
    const option = selectedOption;
    if (!option) return;
    const trimmedStockAlias = stockAlias.trim();
    const trimmedBoardAlias = boardAlias.trim();
    if (!trimmedStockAlias || !trimmedBoardAlias) return;

    const session: WatchSession = {
      origin: window.location.origin,
      thscode: option.thscode,
      stockAlias: trimmedStockAlias,
      boardAlias: trimmedBoardAlias,
      pollIntervalMs: WATCH_POLL_INTERVAL_MS,
      initialQuote:
        option.initialPrice !== null && option.initialChangePct !== null
          ? { price: option.initialPrice, changePct: option.initialChangePct }
          : null,
      boardBrief: option.boardBrief,
    };

    try {
      window.localStorage.setItem(
        WATCH_STORAGE_KEY,
        JSON.stringify({
          thscode: option.thscode,
          boardKey: option.boardKey,
          stockAlias: trimmedStockAlias,
          boardAlias: trimmedBoardAlias,
        } satisfies SavedWatchTarget)
      );
    } catch {
      // 隐私模式等无法写入时忽略
    }

    const existingWindow = pipWindowRef.current;
    const existingRoot = pipRootRef.current;
    if (existingWindow && !existingWindow.closed && existingRoot) {
      existingRoot.render(<WatchWidget session={session} />);
      existingWindow.focus();
      setOpen(false);
      setError(null);
      return;
    }

    const pip = (window as WindowWithPip).documentPictureInPicture;
    if (!pip) {
      setError("当前浏览器不支持画中画小窗，请使用 Chrome / Edge 桌面版");
      return;
    }

    let request: Promise<Window>;
    try {
      // 必须在用户点击的同步执行路径里调用，保留用户手势
      request = pip.requestWindow({ width: 280, height: 132 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "打开小窗失败");
      return;
    }

    void request
      .then((pipWindow) => {
        pipWindow.document.title = "今日待办";
        pipWindow.document.documentElement.lang = "zh-CN";
        pipWindow.document.body.style.cssText =
          "margin:0;height:100vh;overflow:hidden;background:#f6f1df";
        const container = pipWindow.document.createElement("div");
        container.style.cssText = "height:100vh;width:100vw;overflow:hidden";
        pipWindow.document.body.appendChild(container);
        const root = createRoot(container);
        root.render(<WatchWidget session={session} />);
        pipWindowRef.current = pipWindow;
        pipRootRef.current = root;
        setPipOpen(true);
        setOpen(false);
        setError(null);
        pipWindow.addEventListener(
          "pagehide",
          () => {
            if (pipRootRef.current === root) {
              pipRootRef.current = null;
              try {
                root.unmount();
              } catch {
                // 已卸载时忽略
              }
            }
            if (pipWindowRef.current === pipWindow) {
              pipWindowRef.current = null;
            }
            setPipOpen(false);
          },
          { once: true }
        );
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "打开小窗失败");
      });
  };

  const confirmDisabled =
    !selectedOption ||
    !stockAlias.trim() ||
    !boardAlias.trim() ||
    !pipSupported;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title="打开待办便签小窗：盯住一只标的和它所在板块的盘面简况"
        className={`rounded-md border px-2 py-1 text-xs leading-4 transition-colors ${
          pipOpen
            ? "border-accent/30 bg-accent/10 text-accent"
            : "border-line text-inkMuted hover:text-ink"
        }`}
      >
        摸鱼盯盘
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="摸鱼盯盘"
        >
          <div className="flex max-h-[86vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-line bg-canvas shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="text-sm font-medium text-ink">摸鱼盯盘（待办便签）</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-line px-2 py-1 text-xs leading-4 text-inkMuted hover:text-ink"
              >
                关闭
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
              <p className="text-xs leading-5 text-inkMuted">
                选择标的和它当前所属板块；小窗只显示别名和数字，伪装成今日待办，不含股票名称与行情字样。标的现价在交易时段每 3 秒刷新（接口限流时自动退避），非交易时段仅打开时取一次；板块为最新盘后简略数据。
              </p>

              <input
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索标的名称 / 代码 / 所属板块"
                className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none placeholder:text-inkDim focus:border-accent/50"
              />

              <div className="max-h-64 overflow-y-auto rounded-md border border-line">
                {filteredOptions.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-inkDim">
                    {options.length === 0 ? "当前视图没有可选标的" : "没有匹配的标的"}
                  </p>
                ) : (
                  <ul className="divide-y divide-line/60">
                    {filteredOptions.map((option) => {
                      const key = optionKey(option);
                      const active = key === selectedKey;
                      return (
                        <li key={key}>
                          <button
                            type="button"
                            onClick={() => handleSelect(option)}
                            className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors ${
                              active
                                ? "bg-accent/10 text-accent"
                                : "text-ink hover:bg-surface"
                            }`}
                          >
                            <span className="truncate">
                              {option.stockName}{" "}
                              <span className="text-inkDim">{option.ticker}</span>
                            </span>
                            <span className="shrink-0 max-w-[55%] truncate text-[11px] text-inkDim">
                              {option.boardLabel}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {selectedOption ? (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex flex-col gap-1 text-xs text-inkMuted">
                      标的别名
                      <input
                        type="text"
                        value={stockAlias}
                        onChange={(event) => setStockAlias(event.target.value)}
                        className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-accent/50"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-inkMuted">
                      板块别名
                      <input
                        type="text"
                        value={boardAlias}
                        onChange={(event) => setBoardAlias(event.target.value)}
                        className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-accent/50"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-inkDim">
                    别名仅显示在小窗中，建议不要填写股票或板块真实名称。已选：
                    {selectedOption.stockName}（{selectedOption.boardLabel}）
                  </p>
                </div>
              ) : null}

              {!pipSupported ? (
                <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-600">
                  当前浏览器不支持画中画小窗，请使用 Chrome / Edge 桌面版
                </p>
              ) : null}

              {error ? (
                <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1.5 text-xs text-red-500">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md border border-line px-3 py-1.5 text-xs leading-4 text-inkMuted hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={confirmDisabled}
                className="rounded-md border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs leading-4 text-accent transition-colors hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {pipOpen ? "更新小窗" : "打开便签小窗"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
