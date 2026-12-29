import { NextResponse } from "next/server";
import { resolveStockName } from "@/lib/fuyao/historical-prices";
import { createClient } from "@/lib/supabase/server";
import {
  isDevAuthBypassEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const THSCODE_PATTERN = /^\d{6}\.(SH|SZ|BJ)$/;

/** 手动输入未知代码时的名称解析：最近有行情 → 查名称；无行情 → 未知 */
export async function POST(request: Request) {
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

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid body" }, { status: 400 });
  }
  const thscode =
    typeof (body as Record<string, unknown> | null)?.thscode === "string"
      ? ((body as Record<string, unknown>).thscode as string).trim()
      : "";
  if (!THSCODE_PATTERN.test(thscode)) {
    return NextResponse.json({ ok: false, error: "invalid thscode" }, { status: 400 });
  }

  try {
    const result = await resolveStockName(thscode);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.warn(
      "[tracked/resolve] 解析股票名称失败：",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ ok: false, error: "resolve failed" }, { status: 502 });
  }
}
