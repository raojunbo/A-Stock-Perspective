"use client";

import { useEffect, useState, type CSSProperties } from "react";
import {
  WATCH_BACKOFF_MAX_MS,
  disguiseStage,
  formatSignedChange,
  isWatchTradingTime,
  msUntilNextWatchTrading,
  msUntilNextWatchTradingDayStart,
  type WatchQuote,
  type WatchSession,
} from "@/lib/watch/watch";

/** 本次请求结果：成功 / 今日额度已用尽 / 其他失败（按退避重试） */
type LoadResult = "ok" | "daily_limited" | "retry";

type QuoteBody = {
  ok?: boolean;
  error?: string;
  quotes?: {
    thscode?: string;
    price?: number;
    changePct?: number;
    updatedAt?: string;
  }[];
};

/** 仿 macOS 深色模式「备忘录」配色 */
const NOTES_BG = "#1c1c1e";
const NOTES_TEXT = "#f2f2f7";
const NOTES_MUTED = "#98989f";
const NOTES_TERTIARY = "#636366";

const styles: Record<string, CSSProperties> = {
  shell: {
    boxSizing: "border-box",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: "8px 12px 10px",
    background: NOTES_BG,
    border: "1px solid #3a3a3c",
    borderRadius: 10,
    color: NOTES_TEXT,
    fontFamily:
      '-apple-system, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif',
    overflow: "hidden",
  },
  rows: {
    display: "flex",
    flexDirection: "column",
    gap: 1,
    minHeight: 0,
    flex: 1,
    overflowY: "auto",
    overflowX: "hidden",
    scrollbarWidth: "none",
  },
  toolbar: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: 30,
    flexShrink: 0,
  },
  composeButton: {
    width: 30,
    height: 30,
    borderRadius: "50%",
    background: "#2e2e30",
    border: "1px solid #3d3d40",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  toolbarPill: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: 30,
    padding: "0 9px",
    borderRadius: 15,
    background: "#2c2c2e",
    border: "1px solid #3d3d40",
    flexShrink: 0,
  },
  rightPill: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    height: 30,
    padding: "0 10px",
    borderRadius: 15,
    background: "#2c2c2e",
    border: "1px solid #3d3d40",
    flexShrink: 0,
  },
  searchPill: {
    display: "flex",
    alignItems: "center",
    gap: 5,
    height: 30,
    padding: "0 10px",
    borderRadius: 15,
    background: "#2c2c2e",
    border: "1px solid #3d3d40",
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  pillText: {
    fontSize: 12,
    fontWeight: 500,
    color: "#f2f2f7",
    whiteSpace: "nowrap",
  },
  searchText: {
    fontSize: 12,
    color: "#8e8e93",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  pillIcon: {
    display: "block",
    flexShrink: 0,
  },
  dateRow: {
    display: "flex",
    justifyContent: "flex-end",
    fontSize: 10,
    lineHeight: "12px",
    color: NOTES_TERTIARY,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  title: {
    fontSize: 20,
    fontWeight: 700,
    lineHeight: "26px",
    color: NOTES_TEXT,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 13,
    lineHeight: "19px",
    minWidth: 0,
  },
  rowLabel: {
    display: "flex",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
    flexShrink: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** 白色边线圆圈（未勾选样式） */
  circle: {
    width: 11,
    height: 11,
    borderRadius: "50%",
    border: "1.5px solid #e5e5ea",
    boxSizing: "border-box",
    flexShrink: 0,
  },
  /** 二级股票的小一号圆圈 */
  subCircle: {
    width: 10,
    height: 10,
    border: "1.5px solid #d1d1d6",
  },
  /** 龙头：黄色实心圆圈（已勾选样式） */
  leaderCircle: {
    width: 10,
    height: 10,
    borderRadius: "50%",
    background: "#ffd60a",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  mainLabel: {
    fontWeight: 600,
  },
  labelText: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  subRow: {
    fontSize: 12,
    lineHeight: "17px",
    color: "#d1d1d6",
  },
  subLabel: {
    paddingLeft: 14,
  },
  value: {
    display: "flex",
    alignItems: "baseline",
    gap: 6,
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
  },
  pct: {
    fontSize: 12,
  },
  brief: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
    fontSize: 10,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    color: NOTES_MUTED,
  },
  stageTag: {
    padding: "0 4px",
    borderRadius: 3,
    background: "rgba(255, 214, 10, 0.14)",
    color: "#e6c35a",
    fontSize: 10,
    lineHeight: "15px",
  },
  footer: {
    display: "flex",
    justifyContent: "flex-end",
    fontSize: 10,
    lineHeight: "12px",
    color: NOTES_TERTIARY,
    minHeight: 12,
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
  },
};

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 备忘录顶栏时间：2026年12月30日 13:22 */
function formatNoteDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

function initialQuotes(session: WatchSession): Record<string, WatchQuote> {
  const quotes: Record<string, WatchQuote> = {};
  for (const row of session.rows) {
    if (row.kind === "stock" && row.initialQuote) {
      quotes[row.thscode] = row.initialQuote;
    }
  }
  return quotes;
}

export function WatchWidget({ session }: { session: WatchSession }) {
  const [quotes, setQuotes] = useState<Record<string, WatchQuote>>(() =>
    initialQuotes(session)
  );
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    setQuotes(initialQuotes(session));
    setUpdatedAt(null);

    const codes = [
      ...new Set(
        session.rows.flatMap((row) => (row.kind === "stock" ? [row.thscode] : []))
      ),
    ];
    if (codes.length === 0) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = session.pollIntervalMs;
    const controller = new AbortController();
    const url = `${session.origin}/api/workbench/quote?thscodes=${encodeURIComponent(
      codes.join(",")
    )}`;

    const load = async (): Promise<LoadResult> => {
      try {
        const res = await fetch(url, {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        const body = (await res.json().catch(() => null)) as QuoteBody | null;
        if (res.status === 429 && body?.error === "daily_limited") {
          return "daily_limited";
        }
        if (cancelled || !res.ok || !body?.ok || !Array.isArray(body.quotes)) {
          return "retry";
        }
        const next: Record<string, WatchQuote> = {};
        let latest = "";
        for (const item of body.quotes) {
          const price = Number(item.price);
          if (!item.thscode || !Number.isFinite(price)) continue;
          const changePct = Number(item.changePct ?? 0);
          next[item.thscode] = {
            price,
            changePct: Number.isFinite(changePct) ? changePct : 0,
          };
          if (typeof item.updatedAt === "string" && item.updatedAt > latest) {
            latest = item.updatedAt;
          }
        }
        if (Object.keys(next).length === 0) return "retry";
        setQuotes((prev) => ({ ...prev, ...next }));
        setUpdatedAt(latest || new Date().toISOString());
        return "ok";
      } catch {
        return "retry";
      }
    };

    const nextDelayAfterFailure = () =>
      Math.min(WATCH_BACKOFF_MAX_MS, Math.max(10_000, delay * 2));

    const schedule = (ms: number) => {
      if (cancelled) return;
      timer = setTimeout(() => {
        void tick();
      }, Math.max(0, ms));
    };

    /** 按本次结果与当前时间安排下一次请求 */
    const plan = (result: LoadResult) => {
      const now = new Date();
      if (result === "daily_limited") {
        // 今日额度已用尽：接口约定不再自动重试，等下一个交易日开盘恢复
        schedule(msUntilNextWatchTradingDayStart(now));
        return;
      }
      delay = result === "ok" ? session.pollIntervalMs : nextDelayAfterFailure();
      schedule(isWatchTradingTime(now) ? delay : msUntilNextWatchTrading(now));
    };

    const tick = async () => {
      if (cancelled) return;
      const now = new Date();
      if (!isWatchTradingTime(now)) {
        schedule(msUntilNextWatchTrading(now));
        return;
      }
      const result = await load();
      if (cancelled) return;
      plan(result);
    };

    void (async () => {
      // 打开小窗时先取一次当前快照（无论是否交易时段）
      const result = await load();
      if (cancelled) return;
      plan(result);
    })();

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      controller.abort();
    };
  }, [session]);

  const updatedLabel = updatedAt ? formatUpdatedAt(updatedAt) : "";
  const noteDate = formatNoteDate(updatedAt ?? new Date().toISOString());

  return (
    <div style={styles.shell}>
      <style>{`html,body{margin:0;height:100%;overflow:hidden;background:${NOTES_BG}}*{box-sizing:border-box}`}</style>
      <div style={styles.toolbar}>
        <span style={styles.composeButton} aria-hidden>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#f2f2f7"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 5H6.5A2.5 2.5 0 0 0 4 7.5v10A2.5 2.5 0 0 0 6.5 20h10a2.5 2.5 0 0 0 2.5-2.5V12" />
            <path d="M17.6 3.4l3 3L12 15l-4 1 1-4 8.6-8.6z" />
          </svg>
        </span>
        <span style={styles.toolbarPill} aria-hidden>
          <span style={styles.pillText}>格式</span>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="4.5" cy="5.5" r="2.2" />
            <path d="M3.5 5.6l.8.8 1.2-1.3" />
            <path d="M9 5.5h7.5" />
            <circle cx="4.5" cy="13.5" r="2.2" />
            <path d="M9 13.5h7.5" />
          </svg>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="4.5" width="14" height="11" rx="1.8" />
            <path d="M3 9h14M3 12.5h14M8 4.5v11" />
          </svg>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M13.6 5.4l-6.3 6.3a2.4 2.4 0 0 0 3.4 3.4l6.3-6.3a4 4 0 0 0-5.7-5.7L5.1 9.3" />
          </svg>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="10" cy="10" r="7" />
            <path d="M12.7 7.3l-1.2 3.4-3.2 1.2 1.4-3.4 3-1.2z" />
          </svg>
        </span>
        <span style={styles.rightPill} aria-hidden>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10 12.5V3.5" />
            <path d="M7.2 6.2L10 3.4l2.8 2.8" />
            <path d="M7 9.5H5.6A1.6 1.6 0 0 0 4 11.1v4.2A1.6 1.6 0 0 0 5.6 16.9h8.8a1.6 1.6 0 0 0 1.6-1.6v-4.2a1.6 1.6 0 0 0-1.6-1.6H13" />
          </svg>
          <svg
            style={styles.pillIcon}
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#e5e5ea"
            strokeWidth="1.4"
          >
            <circle cx="4.5" cy="10" r="1.3" fill="#e5e5ea" stroke="none" />
            <circle cx="10" cy="10" r="1.3" fill="#e5e5ea" stroke="none" />
            <circle cx="15.5" cy="10" r="1.3" fill="#e5e5ea" stroke="none" />
          </svg>
        </span>
        <span style={styles.searchPill} aria-hidden>
          <svg
            style={styles.pillIcon}
            width="15"
            height="15"
            viewBox="0 0 20 20"
            fill="none"
            stroke="#8e8e93"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <circle cx="8.8" cy="8.8" r="4.8" />
            <path d="M12.5 12.5l4 4" />
          </svg>
          <span style={styles.searchText}>搜索</span>
        </span>
      </div>
      <div style={styles.dateRow}>{noteDate}</div>
      <div style={styles.title}>今日待办</div>

      <div style={styles.rows}>
        {session.rows.length === 0 ? (
          <div style={{ ...styles.row, ...styles.subRow }}>
            <span style={styles.rowLabel}>
              <span style={{ ...styles.circle, ...styles.subCircle }} aria-hidden />
              <span style={styles.labelText}>无待办事项</span>
            </span>
          </div>
        ) : null}
        {session.rows.map((row, index) => {
          if (row.kind === "board") {
            // 板块代表一件事：主项行，右侧附板块简况
            const brief = row.brief;
            const stageLabel = brief ? disguiseStage(brief.stage) : null;
            return (
              <div key={`board-${row.boardKey}-${index}`} style={styles.row}>
                <span
                  style={{ ...styles.rowLabel, ...styles.mainLabel }}
                  title={row.alias}
                >
                  <span style={styles.circle} aria-hidden />
                  <span style={styles.labelText}>{row.alias}</span>
                </span>
                {brief ? (
                  <span style={styles.brief}>
                    <span>
                      {brief.limitUpCount} 项 · 峰 {brief.maxBoard}
                    </span>
                    {stageLabel ? (
                      <span style={styles.stageTag}>{stageLabel}</span>
                    ) : null}
                  </span>
                ) : (
                  <span style={styles.brief}>--</span>
                )}
              </div>
            );
          }
          // 板块内的股票代表这件事拆分的任务：子项行，缩进只展示涨幅（白色）
          const quote = quotes[row.thscode] ?? null;
          return (
            <div
              key={`stock-${row.thscode}-${index}`}
              style={{ ...styles.row, ...styles.subRow }}
            >
              <span
                style={{ ...styles.rowLabel, ...styles.subLabel }}
                title={row.alias}
              >
                {row.isLeader ? (
                  <span style={styles.leaderCircle} aria-hidden>
                    <svg
                      width="8"
                      height="8"
                      viewBox="0 0 12 12"
                      fill="none"
                      stroke="#1c1c1e"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M2.4 6.4l2.4 2.4 4.8-5.2" />
                    </svg>
                  </span>
                ) : (
                  <span
                    style={{ ...styles.circle, ...styles.subCircle }}
                    aria-hidden
                  />
                )}
                <span style={styles.labelText}>{row.alias}</span>
              </span>
              <span style={{ ...styles.value, color: NOTES_TEXT }}>
                <span style={styles.pct}>
                  {quote ? formatSignedChange(quote.changePct) : "--"}
                </span>
              </span>
            </div>
          );
        })}
      </div>

      <div style={styles.footer}>
        {updatedLabel ? <span>更新于 {updatedLabel}</span> : null}
      </div>
    </div>
  );
}
