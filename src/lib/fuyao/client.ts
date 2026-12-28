/** 同花顺扶摇金融数据 API 客户端（仅服务端使用） */

const BASE_URL = "https://fuyao.aicubes.cn";

/** 全局并发与最小请求间隔：账户按秒限流，超过会返回 HTTP 429 + code=4001 */
const MAX_CONCURRENT = 3;
const MIN_START_INTERVAL_MS = 110;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 20_000;

export class FuyaoApiError extends Error {
  readonly code: number | null;
  readonly status?: number;
  /** 限流原因：rate_limited=请求过快，可退避重试；daily_limited=今日额度已用尽，次日才恢复 */
  readonly reason?: "rate_limited" | "daily_limited";

  constructor(
    message: string,
    code: number | null,
    status?: number,
    reason?: "rate_limited" | "daily_limited"
  ) {
    super(message);
    this.name = "FuyaoApiError";
    this.code = code;
    this.status = status;
    this.reason = reason;
  }
}

function apiKey(): string {
  const key = process.env.FUYAO_API_KEY?.trim();
  if (!key) throw new FuyaoApiError("未配置环境变量 FUYAO_API_KEY", null);
  return key;
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

let active = 0;
const waiters: (() => void)[] = [];
let lastStartedAt = 0;

async function acquire(): Promise<void> {
  while (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  active += 1;
  const wait = lastStartedAt + MIN_START_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastStartedAt = Date.now();
}

function release(): void {
  active -= 1;
  waiters.shift()?.();
}

type Envelope<T> = {
  code?: number;
  message?: string;
  data?: T;
};

/** 发起一次扶摇 GET 请求，返回信封中的 data；限流与网络错误自动退避重试 */
export async function fuyaoGet<T>(
  path: string,
  query: Record<string, string | number | undefined> = {}
): Promise<T> {
  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let retryable = false;
    await acquire();
    try {
      const response = await fetch(url, {
        headers: { "X-api-key": apiKey(), accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      let body: Envelope<T> | null = null;
      try {
        body = (await response.json()) as Envelope<T>;
      } catch {
        body = null;
      }

      if (response.ok && body?.code === 0 && body.data !== undefined) {
        return body.data;
      }

      if (body?.code === 2001) {
        throw new FuyaoApiError("同花顺接口 Key 无效（code=2001）", 2001, response.status);
      }

      if (response.status === 429 || body?.code === 4001) {
        const message = body?.message ?? "rate_limited";
        if (message.includes("daily_limited")) {
          throw new FuyaoApiError(
            "同花顺接口今日额度已用尽",
            4001,
            429,
            "daily_limited"
          );
        }
        lastError = new FuyaoApiError(
          `同花顺接口限流：${message}`,
          4001,
          429,
          "rate_limited"
        );
        retryable = true;
      } else if (response.status >= 500) {
        lastError = new FuyaoApiError(`同花顺接口暂不可用（${response.status}）`, null, response.status);
        retryable = true;
      } else {
        throw new FuyaoApiError(
          `同花顺接口错误：${body?.message ?? `HTTP ${response.status}`}`,
          body?.code ?? null,
          response.status
        );
      }
    } catch (error) {
      if (error instanceof FuyaoApiError) throw error;
      lastError = error;
      retryable = true;
    } finally {
      release();
    }

    if (!retryable) break;
    await sleep(Math.min(4000, 400 * 2 ** (attempt - 1)));
  }

  throw lastError instanceof Error
    ? lastError
    : new FuyaoApiError("同花顺接口请求失败", null);
}
