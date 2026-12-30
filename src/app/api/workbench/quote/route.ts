import { NextResponse } from "next/server";
import { FuyaoApiError, fuyaoGet } from "@/lib/fuyao/client";
import { createClient } from "@/lib/supabase/server";
import { isDevAuthBypassEnabled, isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type SnapshotItem = {
  thscode: string;
  ticker?: string;
  volume?: number;
  turnover?: number;
  last_price?: number;
  price_change?: number;
  price_change_ratio_pct?: number;
  open_price?: number;
  high_price?: number;
  low_price?: number;
  prev_price?: number;
};

type SnapshotResponse = {
  timestamp?: number | null;
  total?: number;
  item?: SnapshotItem[];
};

const THSCODE_PATTERN = /^\d{6}\.(SH|SZ|BJ)$/;
/** 单次最多查询的标的数（与同花顺快照接口单批上限一致） */
const MAX_QUOTE_CODES = 100;

/** 多只标的的实时数字行情（仅返回数字，不返回股票名称与任何行情术语） */
export async function GET(request: Request) {
  if (!isDevAuthBypassEnabled()) {
    if (!isSupabaseConfigured()) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
    }
  }

  const thscodes = [
    ...new Set(
      (new URL(request.url).searchParams.get("thscodes") ?? "")
        .split(",")
        .map((code) => code.trim())
        .filter(Boolean)
    ),
  ];
  if (
    thscodes.length === 0 ||
    thscodes.length > MAX_QUOTE_CODES ||
    thscodes.some((code) => !THSCODE_PATTERN.test(code))
  ) {
    return NextResponse.json({ ok: false, error: "invalid thscodes" }, { status: 400 });
  }

  try {
    const data = await fuyaoGet<SnapshotResponse>("/api/a-share/prices/snapshot", {
      thscodes: thscodes.join(","),
    });
    const updatedAt = new Date().toISOString();
    const quotes = (data.item ?? []).flatMap((item) => {
      const price = Number(item.last_price);
      if (!item.thscode || !Number.isFinite(price) || price <= 0) return [];
      return [
        {
          thscode: item.thscode,
          price,
          changePct: Number(item.price_change_ratio_pct ?? 0),
          priceChange: Number(item.price_change ?? 0),
          updatedAt,
        },
      ];
    });
    return NextResponse.json({ ok: true, quotes });
  } catch (error) {
    if (
      error instanceof FuyaoApiError &&
      (error.code === 4001 || error.status === 429)
    ) {
      console.warn("[watch/quote] 实时行情被限流：", error.message);
      return NextResponse.json(
        { ok: false, error: error.reason === "daily_limited" ? "daily_limited" : "rate_limited" },
        { status: 429 }
      );
    }
    console.warn(
      "[watch/quote] 获取实时行情失败：",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { ok: false, error: "quote unavailable" },
      { status: 502 }
    );
  }
}
