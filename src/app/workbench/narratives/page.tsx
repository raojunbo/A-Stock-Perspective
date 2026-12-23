import { promises as fs } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import type { DailyNarrativeLedger, NarrativeTokenStat } from "@/lib/types";

const NARRATIVES_DIR = path.join(process.cwd(), ".data", "fuyao", "narratives");

export const metadata: Metadata = { title: "分词台账 · A股超短大局观" };
export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ date?: string | string[] }>;
};

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const STATUS_META: Record<NarrativeTokenStat["status"], { label: string; className: string }> = {
  grouped: { label: "成组", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  below: { label: "未达阈值", className: "bg-line text-inkMuted" },
  noise: { label: "噪声过滤", className: "bg-line text-inkMuted line-through" },
};

export default async function NarrativesPage({ searchParams }: Props) {
  const params = await searchParams;

  let dates: string[] = [];
  try {
    dates = (await fs.readdir(NARRATIVES_DIR))
      .filter((file) => /^\d{4}-\d{2}-\d{2}\.json$/.test(file))
      .map((file) => file.replace(".json", ""))
      .sort();
  } catch {
    dates = [];
  }

  const requested = one(params.date);
  const date = requested && dates.includes(requested) ? requested : dates[dates.length - 1];

  let ledger: DailyNarrativeLedger | null = null;
  if (date) {
    try {
      ledger = JSON.parse(
        await fs.readFile(path.join(NARRATIVES_DIR, `${date}.json`), "utf8")
      ) as DailyNarrativeLedger;
    } catch {
      ledger = null;
    }
  }

  const tokens = ledger?.tokens ?? [];
  const summary: Record<NarrativeTokenStat["status"], number> = {
    grouped: tokens.filter((token) => token.status === "grouped").length,
    below: tokens.filter((token) => token.status === "below").length,
    noise: tokens.filter((token) => token.status === "noise").length,
  };
  const dateIndex = date ? dates.indexOf(date) : -1;
  const prevDate = dateIndex > 0 ? dates[dateIndex - 1] : null;
  const nextDate = dateIndex >= 0 && dateIndex < dates.length - 1 ? dates[dateIndex + 1] : null;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-semibold text-ink">分词台账</h1>
        <p className="text-xs text-inkDim">
          当日涨停原因拆词明细（按家数降序）：<span className="text-amber-700 dark:text-amber-300">成组</span>（≥4 家，进情绪周期演变）、未达阈值（非噪声但不足 4 家）、噪声过滤（交易属性 / 独立个股事件）——供分词规则优化回溯。
        </p>
      </header>

      {dates.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
          <p className="text-sm text-inkMuted">暂无分词台账</p>
          <p className="mt-2 text-xs text-inkDim">
            盘后作业（/api/cron/daily 或首次页面加载）运行后会逐日生成 .data/fuyao/narratives 台账。
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <form method="get" className="flex items-center gap-2">
              <select
                name="date"
                defaultValue={date}
                className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber-500/60"
              >
                {dates
                  .slice()
                  .reverse()
                  .map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
              </select>
              <button
                type="submit"
                className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink transition-colors hover:border-amber-500/40"
              >
                切换日期
              </button>
            </form>
            {prevDate ? (
              <a
                href={`/workbench/narratives?date=${prevDate}`}
                className="text-xs text-inkMuted hover:text-accent"
              >
                ← {prevDate}
              </a>
            ) : null}
            {nextDate ? (
              <a
                href={`/workbench/narratives?date=${nextDate}`}
                className="text-xs text-inkMuted hover:text-accent"
              >
                {nextDate} →
              </a>
            ) : null}
            <span className="text-[11px] text-inkDim">
              总 {tokens.length} 个分词 · 成组 {summary.grouped} · 未达阈值 {summary.below} · 噪声过滤{" "}
              {summary.noise}
            </span>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-canvas">
            <div className="grid grid-cols-[minmax(140px,1.2fr)_64px_88px_minmax(200px,2fr)] gap-3 border-b border-line bg-surface/70 px-4 py-2.5 text-[11px] font-medium text-inkMuted">
              <span>分词</span>
              <span className="text-right">家数</span>
              <span>状态</span>
              <span>个股</span>
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              {tokens.map((token) => {
                const meta = STATUS_META[token.status];
                const names = token.stocks.map((stock) => stock.name).join("、");
                return (
                  <div
                    key={token.name}
                    className="grid grid-cols-[minmax(140px,1.2fr)_64px_88px_minmax(200px,2fr)] items-center gap-3 border-b border-line/60 px-4 py-2.5 text-xs last:border-b-0 hover:bg-surface/40"
                  >
                    <span
                      className={`min-w-0 truncate font-medium text-ink ${
                        token.status === "noise" ? "text-inkMuted line-through" : ""
                      }`}
                    >
                      {token.name}
                    </span>
                    <span className="text-right text-ink">{token.count}</span>
                    <span>
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] ${meta.className}`}>
                        {meta.label}
                      </span>
                    </span>
                    <span className="min-w-0 truncate text-inkMuted" title={names}>
                      {names}
                    </span>
                  </div>
                );
              })}
              {tokens.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-inkMuted">
                  当日无有效涨停原因分词。
                </p>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
