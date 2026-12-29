import { NextResponse } from "next/server";
import { backfillBoardStocksHistory } from "@/lib/fuyao/historical-prices";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  isDevAuthBypassEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 跟踪 / 恢复跟踪后批量补齐该跟踪板块 active 股票的历史行情缺口（只补缺失日期） */
export async function POST(request: Request) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid body" }, { status: 400 });
  }
  const payload = (body ?? {}) as Record<string, unknown>;
  const trackedBoardId =
    typeof payload.trackedBoardId === "string" ? payload.trackedBoardId.trim() : "";
  if (!trackedBoardId) {
    return NextResponse.json({ ok: false, error: "invalid params" }, { status: 400 });
  }

  const devBypass = isDevAuthBypassEnabled();
  if (!devBypass) {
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
    const { data: board, error: boardError } = await supabase
      .from("user_tracked_boards")
      .select("id")
      .eq("id", trackedBoardId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (boardError || !board) {
      return NextResponse.json({ ok: false, error: "board not found" }, { status: 404 });
    }
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "server not configured" }, { status: 500 });
  }

  const written = await backfillBoardStocksHistory({ trackedBoardId });
  return NextResponse.json({ ok: true, written });
}
