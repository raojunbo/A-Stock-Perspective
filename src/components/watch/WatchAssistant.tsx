"use client";

import { useEffect, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DEFAULT_BOARD_ALIAS,
  DEFAULT_STOCK_ALIAS,
  WATCH_POLL_INTERVAL_MS,
  WATCH_STORAGE_KEY,
  WATCH_STYLE_OPTIONS,
  WATCH_STYLE_STORAGE_KEY,
  isSupportedWatchStyle,
  type SavedWatchTarget,
  type WatchOption,
  type WatchSession,
  type WatchStyle,
  type WatchStyleOption,
} from "@/lib/watch/watch";
import { WatchWidget } from "@/components/watch/WatchWidget";

type DocumentPictureInPicture = {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
};
type WindowWithPip = Window & {
  documentPictureInPicture?: DocumentPictureInPicture;
};

/** 画中画小窗及其 React Root 挂在模块级：切换左侧 tab 时不关闭小窗 */
let pipWindow: Window | null = null;
let pipRoot: Root | null = null;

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

export function WatchAssistant({
  options,
  latestDate,
}: {
  options: WatchOption[];
  latestDate: string;
}) {
  const [style, setStyle] = useState<WatchStyle>("todo");
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stockAlias, setStockAlias] = useState(DEFAULT_STOCK_ALIAS);
  const [boardAlias, setBoardAlias] = useState(DEFAULT_BOARD_ALIAS);
  const [error, setError] = useState<string | null>(null);
  const [pipOpen, setPipOpen] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(WATCH_STYLE_STORAGE_KEY);
      if (isSupportedWatchStyle(raw)) setStyle(raw);
    } catch {
      // 隐私模式等无法读取时忽略
    }
    if (pipWindow && !pipWindow.closed) setPipOpen(true);
  }, []);

  useEffect(() => {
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
  }, [options]);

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

  const chooseStyle = (option: WatchStyleOption) => {
    if (!option.supported) return;
    setStyle(option.id);
    try {
      window.localStorage.setItem(WATCH_STYLE_STORAGE_KEY, option.id);
    } catch {
      // 隐私模式等无法写入时忽略
    }
  };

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

    const existingWindow = pipWindow;
    const existingRoot = pipRoot;
    if (existingWindow && !existingWindow.closed && existingRoot) {
      existingRoot.render(<WatchWidget session={session} />);
      existingWindow.focus();
      setPipOpen(true);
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
      .then((win) => {
        win.document.title = "今日待办";
        win.document.documentElement.lang = "zh-CN";
        win.document.body.style.cssText =
          "margin:0;height:100vh;overflow:hidden;background:#f6f1df";
        const container = win.document.createElement("div");
        container.style.cssText = "height:100vh;width:100vw;overflow:hidden";
        win.document.body.appendChild(container);
        const root = createRoot(container);
        root.render(<WatchWidget session={session} />);
        pipWindow = win;
        pipRoot = root;
        setPipOpen(true);
        setError(null);
        win.addEventListener(
          "pagehide",
          () => {
            if (pipRoot === root) {
              pipRoot = null;
              try {
                root.unmount();
              } catch {
                // 已卸载时忽略
              }
            }
            if (pipWindow === win) {
              pipWindow = null;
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
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-semibold text-ink">盯盘助手</h1>
        <p className="text-xs leading-5 text-inkDim">
          摸鱼盯盘已迁移到本页：选择助手风格与标的，即可打开伪装成待办便签的画中画小窗。
        </p>
      </header>

      <div className="rounded-lg border border-line bg-canvas p-4">
        <h2 className="text-sm font-medium text-ink">助手风格</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {WATCH_STYLE_OPTIONS.map((option) => {
            const active = style === option.id;
            const disabled = !option.supported;
            return (
              <button
                key={option.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => chooseStyle(option)}
                className={`flex flex-col items-start gap-1 rounded-md border px-3 py-2.5 text-left transition-colors ${
                  disabled
                    ? "cursor-not-allowed border-line/60 bg-surface/40 opacity-70"
                    : active
                      ? "border-accent/40 bg-accent/10"
                      : "border-line hover:bg-surface"
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`text-sm font-medium ${
                      active ? "text-accent" : "text-ink"
                    }`}
                  >
                    {option.label}
                  </span>
                  {disabled ? (
                    <span className="rounded bg-line px-1 py-0.5 text-[10px] leading-none text-inkDim">
                      暂不支持
                    </span>
                  ) : active ? (
                    <span className="rounded bg-accent/15 px-1 py-0.5 text-[10px] leading-none text-accent">
                      当前使用
                    </span>
                  ) : null}
                </span>
                <span className="text-[11px] leading-4 text-inkMuted">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-col gap-3 rounded-lg border border-line bg-canvas p-4">
        <h2 className="text-sm font-medium text-ink">标的与别名</h2>
        <p className="text-xs leading-5 text-inkMuted">
          选择标的和它当前所属板块；小窗只显示别名和数字，不含股票名称与行情字样。标的现价在交易时段每
          3 秒刷新（接口限流时自动退避），非交易时段仅打开时取一次；板块为最新盘后简略数据
          {latestDate ? `（${latestDate}）` : ""}。
        </p>

        <input
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="搜索标的名称 / 代码 / 所属板块"
          className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none placeholder:text-inkDim focus:border-accent/50"
        />

        <div className="max-h-72 overflow-y-auto rounded-md border border-line">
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
                      <span className="max-w-[55%] shrink-0 truncate text-[11px] text-inkDim">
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
                标的别名（主项 · 事项）
                <input
                  type="text"
                  value={stockAlias}
                  onChange={(event) => setStockAlias(event.target.value)}
                  className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-accent/50"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-inkMuted">
                板块别名（子项）
                <input
                  type="text"
                  value={boardAlias}
                  onChange={(event) => setBoardAlias(event.target.value)}
                  className="rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-accent/50"
                />
              </label>
            </div>
            <p className="text-[11px] text-inkDim">
              主项（事项）代表最关注的票或计划的龙头票，子项代表该板块其他票的情况；别名仅显示在小窗中，建议不要填写股票或板块真实名称。已选：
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

        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          {pipOpen ? (
            <span className="mr-auto text-[11px] text-inkDim">便签小窗已打开</span>
          ) : null}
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
    </section>
  );
}
