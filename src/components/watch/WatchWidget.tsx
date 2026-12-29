"use client";

import { useEffect, useState, type CSSProperties } from "react";
import {
  WATCH_BACKOFF_MAX_MS,
  disguiseStage,
  formatSignedPct,
  isWatchTradingTime,
  msUntilNextWatchTrading,
  msUntilNextWatchTradingDayStart,
  type WatchSession,
} from "@/lib/watch/watch";

/** 本次请求结果：成功 / 今日额度已用尽 / 其他失败（按退避重试） */
type LoadResult = "ok" | "daily_limited" | "retry";

type QuoteBody = {
  ok?: boolean;
  error?: string;
  quote?: {
    price?: number;
    changePct?: number;
    updatedAt?: string;
  };
};

const PAPER_BG = "#f6f1df";
const ROW_TEXT = "#4a4337";
const UP_COLOR = "#b5483a";
const DOWN_COLOR = "#3d7a57";
const FLAT_COLOR = "#6f6654";

const styles: Record<string, CSSProperties> = {
  shell: {
    boxSizing: "border-box",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: 6,
    padding: "10px 12px",
    background: PAPER_BG,
    border: "1px solid #e4dcc4",
    borderRadius: 10,
    color: ROW_TEXT,
    fontFamily:
      '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 11,
    lineHeight: "14px",
    color: "#8a7f68",
    letterSpacing: "0.04em",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: "50%",
    background: "#d8ccad",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    fontSize: 13,
    lineHeight: "18px",
    minWidth: 0,
  },
  rowLabel: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
    flexShrink: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  circle: {
    width: 9,
    height: 9,
    flexShrink: 0,
    borderRadius: "50%",
    border: "1.5px solid #c3b89c",
    boxSizing: "border-box",
  },
  mainLabel: {
    fontWeight: 500,
  },
  subRow: {
    fontSize: 12,
    lineHeight: "16px",
  },
  subLabel: {
    paddingLeft: 15,
  },
  subCircle: {
    width: 7,
    height: 7,
    border: "1.5px solid #cfc4a8",
  },
  value: {
    display: "flex",
    alignItems: "baseline",
    gap: 6,
    flexShrink: 0,
    fontVariantNumeric: "tabular-nums",
  },
  price: {
    fontSize: 14,
    fontWeight: 600,
  },
  progressTrack: {
    display: "block",
    width: 34,
    height: 4,
    borderRadius: 2,
    background: "#e3d9bd",
    overflow: "hidden",
    alignSelf: "center",
    flexShrink: 0,
  },
  progressFill: {
    display: "block",
    height: "100%",
    borderRadius: 2,
    transition: "width 0.3s ease",
  },
  pct: {
    fontSize: 12,
  },
  brief: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    color: "#7c725d",
  },
  stageTag: {
    padding: "0 4px",
    borderRadius: 3,
    background: "#e8dfc6",
    color: "#8a7f68",
    fontSize: 10,
    lineHeight: "15px",
  },
  footer: {
    display: "flex",
    justifyContent: "flex-end",
    fontSize: 10,
    lineHeight: "12px",
    color: "#a39880",
    minHeight: 12,
    fontVariantNumeric: "tabular-nums",
  },
};

function quoteColor(changePct: number): string {
  if (changePct > 0) return UP_COLOR;
  if (changePct < 0) return DOWN_COLOR;
  return FLAT_COLOR;
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function WatchWidget({ session }: { session: WatchSession }) {
  const [quote, setQuote] = useState<{ price: number; changePct: number } | null>(
    session.initialQuote
  );
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    setQuote(session.initialQuote);
    setUpdatedAt(null);

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = session.pollIntervalMs;
    const controller = new AbortController();
    const url = `${session.origin}/api/workbench/quote?thscode=${encodeURIComponent(
      session.thscode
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
        if (cancelled || !res.ok || !body?.ok || !body.quote) return "retry";
        const price = Number(body.quote.price);
        const changePct = Number(body.quote.changePct ?? 0);
        if (!Number.isFinite(price)) return "retry";
        setQuote({ price, changePct: Number.isFinite(changePct) ? changePct : 0 });
        setUpdatedAt(
          typeof body.quote.updatedAt === "string"
            ? body.quote.updatedAt
            : new Date().toISOString()
        );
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

  const hasQuote = quote !== null;
  const color = hasQuote ? quoteColor(quote.changePct) : FLAT_COLOR;
  const brief = session.boardBrief;
  const stageLabel = brief ? disguiseStage(brief.stage) : null;
  const progressPct =
    quote !== null && quote.changePct !== 0
      ? Math.min(100, Math.max(4, (Math.abs(quote.changePct) / 10) * 100))
      : 0;
  const updatedLabel = updatedAt ? formatUpdatedAt(updatedAt) : "";

  return (
    <div style={styles.shell}>
      <style>{`html,body{margin:0;height:100%;overflow:hidden;background:${PAPER_BG}}*{box-sizing:border-box}`}</style>
      <div style={styles.header}>
        <span>今日待办</span>
        <span style={styles.dot} aria-hidden />
      </div>

      <div style={styles.row}>
        <span style={{ ...styles.rowLabel, ...styles.mainLabel }}>
          <span style={styles.circle} aria-hidden />
          <span>{session.stockAlias}</span>
        </span>
        <span style={{ ...styles.value, color }}>
          <span style={styles.price}>{hasQuote ? quote.price.toFixed(2) : "--"}</span>
          <span style={styles.progressTrack} aria-hidden>
            <span
              style={{
                ...styles.progressFill,
                width: `${progressPct}%`,
                background: color,
              }}
            />
          </span>
          <span style={styles.pct}>
            {hasQuote ? formatSignedPct(quote.changePct) : "--"}
          </span>
        </span>
      </div>

      <div style={{ ...styles.row, ...styles.subRow }}>
        <span style={{ ...styles.rowLabel, ...styles.subLabel }}>
          <span style={{ ...styles.circle, ...styles.subCircle }} aria-hidden />
          <span>{session.boardAlias}</span>
        </span>
        {brief ? (
          <span style={styles.brief}>
            <span>
              {brief.limitUpCount} 项 · 峰 {brief.maxBoard} · 活 {brief.aliveCount} ·{" "}
              {Math.round(brief.sealRate * 100)}%
            </span>
            {stageLabel ? <span style={styles.stageTag}>{stageLabel}</span> : null}
          </span>
        ) : (
          <span style={styles.brief}>--</span>
        )}
      </div>

      <div style={styles.footer}>
        {updatedLabel ? <span>更新于 {updatedLabel}</span> : null}
      </div>
    </div>
  );
}
