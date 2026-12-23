import { fuyaoGet } from "@/lib/fuyao/client";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{
    endpoint?: string | string[];
    date?: string | string[];
    page?: string | string[];
    size?: string | string[];
    thscode?: string | string[];
    concept?: string | string[];
  }>;
};

type EndpointConfig = {
  label: string;
  path: string;
  /** 是否按交易日查询 */
  byDate: boolean;
  /** 是否支持分页 */
  paging: boolean;
  /** 是否按个股代码查询 */
  byStock?: boolean;
  /** 是否按概念代码查询（thscode，如 885431.TI） */
  byConcept?: boolean;
  /** 固定附加参数 */
  fixedQuery?: Record<string, string>;
  /** size 上限（默认 200） */
  maxSize?: number;
};

const ENDPOINTS: Record<string, EndpointConfig> = {
  "limit-up-pool": {
    label: "涨停股票池 limit-up-pool",
    path: "/api/a-share/special-data/limit-up-pool",
    byDate: true,
    paging: true,
  },
  "limit-down-pool": {
    label: "跌停股票池 limit-down-pool",
    path: "/api/a-share/special-data/limit-down-pool",
    byDate: true,
    paging: true,
  },
  "limit-break-pool": {
    label: "炸板股票池 limit-break-pool",
    path: "/api/a-share/special-data/limit-break-pool",
    byDate: true,
    paging: true,
  },
  "limit-up-ladder": {
    label: "连板天梯 limit-up-ladder（近 30 个交易日）",
    path: "/api/a-share/special-data/limit-up-ladder",
    byDate: false,
    paging: false,
  },
  "stock-sectors": {
    label: "个股概念板块 ths-index-list-by-stock",
    path: "/api/a-share-index/constituents/ths-index-list-by-stock",
    byDate: false,
    paging: false,
    byStock: true,
  },
  "concept-catalog": {
    label: "概念板块目录 ths-index-list",
    path: "/api/a-share-index/catalog/ths-index-list",
    byDate: false,
    paging: false,
    fixedQuery: { tag: "cn_concept" },
  },
  "concept-constituents": {
    label: "概念成分股 ths-stock-list",
    path: "/api/a-share-index/constituents/ths-stock-list",
    byDate: false,
    paging: false,
    byConcept: true,
  },
  "new-concepts": {
    label: "新增概念 new-concepts（需同花顺 AI 客户端，预期 code=2004）",
    path: "/api/a-share-index/baseinfo/new-concepts",
    byDate: false,
    paging: true,
    maxSize: 15,
  },
};

const DEFAULT_ENDPOINT = "limit-up-pool";

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** 最近一个已收盘交易日（默认日期，不处理节假日，仅作初值） */
function defaultDate(): string {
  const shanghai = new Date(Date.now() + 8 * 3600_000);
  const minutes = shanghai.getUTCHours() * 60 + shanghai.getUTCMinutes();
  const cursor = new Date(`${shanghai.toISOString().slice(0, 10)}T12:00:00Z`);
  if (minutes < 15 * 60 + 30) cursor.setUTCDate(cursor.getUTCDate() - 1);
  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return cursor.toISOString().slice(0, 10);
}

function summarize(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const payload = data as {
    item?: unknown;
    pagination?: { total?: number; pages?: number };
  };
  const parts: string[] = [];
  if (Array.isArray(payload.item)) parts.push(`item ${payload.item.length} 条`);
  if (payload.pagination?.total != null) {
    parts.push(`total ${payload.pagination.total} · pages ${payload.pagination.pages ?? "-"}`);
  }
  return parts.join(" · ");
}

export default async function ApiTestPage({ searchParams }: Props) {
  const params = await searchParams;
  const rawEndpoint = one(params.endpoint);
  const endpoint =
    rawEndpoint && ENDPOINTS[rawEndpoint] ? rawEndpoint : DEFAULT_ENDPOINT;
  const config = ENDPOINTS[endpoint];

  const rawDate = one(params.date);
  const date =
    rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : defaultDate();
  const page = Math.max(1, Number(one(params.page)) || 1);
  const size = Math.min(200, Math.max(1, Number(one(params.size)) || 5));

  const rawStocks = one(params.thscode) ?? "";
  const stocks = rawStocks
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^\d{6}\.(SH|SZ|BJ)$/.test(code))
    .slice(0, 100);
  const stockQuery = stocks.length > 0 ? stocks.join(",") : "002077.SZ";

  const rawConcept = one(params.concept);
  const conceptInput = rawConcept?.trim().toUpperCase() ?? "";
  const conceptCode = /^\d{6}\.(TI|SH|SZ)$/.test(conceptInput) ? conceptInput : "885431.TI";

  const query: Record<string, string | number> = {};
  if (config.byDate) {
    query.date_ms = Date.parse(`${date}T00:00:00+08:00`);
  }
  if (config.paging) {
    query.page = page;
    query.size = Math.min(config.maxSize ?? 200, size);
  }
  if (config.byStock) {
    query.thscode = stockQuery;
    query.type = "cn_concept";
  }
  if (config.byConcept) {
    query.thscode = conceptCode;
  }
  Object.assign(query, config.fixedQuery);

  let json = "";
  let summary = "";
  let elapsed = 0;
  let error = "";
  const startedAt = Date.now();
  try {
    const data = await fuyaoGet<unknown>(config.path, query);
    elapsed = Date.now() - startedAt;
    summary = summarize(data);
    json = JSON.stringify(data, null, 2);
  } catch (err) {
    elapsed = Date.now() - startedAt;
    error = err instanceof Error ? err.message : String(err);
  }

  return (
    <section className="min-w-0">
      <h1 className="text-base font-semibold text-ink">接口测试</h1>
      <p className="mt-1 text-xs text-inkDim">
        直接查看同花顺扶摇接口返回的原始 JSON，用于确认字段结构、数据量与后续存储规划。
      </p>

      <form
        method="get"
        className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface/60 px-4 py-3"
      >
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-inkMuted">接口</span>
          <select
            name="endpoint"
            defaultValue={endpoint}
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber-500/60"
          >
            {Object.entries(ENDPOINTS).map(([id, item]) => (
              <option key={id} value={id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        {config.byDate ? (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-inkMuted">交易日</span>
            <input
              type="date"
              name="date"
              defaultValue={date}
              className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber-500/60"
            />
          </label>
        ) : null}

        {config.byStock ? (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-inkMuted">个股代码（最多 100 个，逗号分隔）</span>
            <input
              type="text"
              name="thscode"
              defaultValue={stockQuery}
              className="w-72 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-amber-500/60"
            />
          </label>
        ) : null}

        {config.byConcept ? (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-inkMuted">概念代码（如 885431.TI）</span>
            <input
              type="text"
              name="concept"
              defaultValue={conceptCode}
              className="w-44 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-amber-500/60"
            />
          </label>
        ) : null}

        {config.paging ? (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-inkMuted">page</span>
              <input
                type="number"
                name="page"
                min={1}
                defaultValue={page}
                className="w-20 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber-500/60"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-inkMuted">size（≤{config.maxSize ?? 200}）</span>
              <input
                type="number"
                name="size"
                min={1}
                max={config.maxSize ?? 200}
                defaultValue={size}
                className="w-24 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber-500/60"
              />
            </label>
          </>
        ) : null}

        <button
          type="submit"
          className="rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-onAccent transition-opacity hover:opacity-90"
        >
          请求
        </button>
      </form>

      <div className="mt-4 rounded-lg border border-line bg-surface/60">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2.5 text-[11px] text-inkMuted">
          <span className="font-mono text-ink">GET {config.path}</span>
          {summary ? <span>{summary}</span> : null}
          <span>{elapsed} ms</span>
        </div>
        {error ? (
          <p className="px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
            请求失败：{error}
          </p>
        ) : (
          <pre className="max-h-[70vh] overflow-auto px-4 py-3 font-mono text-[11px] leading-relaxed text-ink">
            {json}
          </pre>
        )}
      </div>
    </section>
  );
}
