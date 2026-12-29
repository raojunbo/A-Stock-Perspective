import { NextResponse } from "next/server";
import { backfillTrackedStockHistory } from "@/lib/fuyao/historical-prices";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  isDevAuthBypassEnabled,
  isSupabaseConfigured,
} from "@/lib/supabase/config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const THSCODE_PATTERN = /^\d{6}\.(SH|SZ|BJ)$/;

type BoardRow = { id: string; source_start_date: string; status: string };
type StockRow = { name: string; ticker: string | null; joined_date: string };

/** 手动添加股票后回补历史行情（先校验登录用户与板块归属，再用 service role 写行情） */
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
  const thscode = typeof payload.thscode === "string" ? payload.thscode.trim() : "";
  const mode = payload.mode === "gap" ? "gap" : "manual";
  if (!trackedBoardId || !THSCODE_PATTERN.test(thscode)) {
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

  try {
    const { data: boardData, error: boardError } = await admin
      .from("user_tracked_boards")
      .select("id, source_start_date, status")
      .eq("id", trackedBoardId)
      .maybeSingle();
    if (boardError) throw boardError;
    const board = boardData as BoardRow | null;
    if (!board) {
      return NextResponse.json({ ok: false, error: "board not found" }, { status: 404 });
    }
    const { data: stockData, error: stockError } = await admin
      .from("user_tracked_board_stocks")
      .select("name, ticker, joined_date")
      .eq("tracked_board_id", trackedBoardId)
      .eq("thscode", thscode)
      .maybeSingle();
    if (stockError) throw stockError;
    const stock = stockData as StockRow | null;
    if (!stock) {
      return NextResponse.json({ ok: false, error: "stock not found" }, { status: 404 });
    }

    const preserveJoinedDate = mode === "gap";
    const result = await backfillTrackedStockHistory({
      trackedBoardId,
      thscode,
      name: stock.name,
      ticker: stock.ticker ?? undefined,
      sourceStartDate: preserveJoinedDate
        ? stock.joined_date || board.source_start_date
        : board.source_start_date,
      preserveJoinedDate,
    });
    if (!result) {
      return NextResponse.json({ ok: false, error: "backfill failed" }, { status: 502 });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.warn(
      "[tracked/backfill] 回补历史行情失败：",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ ok: false, error: "backfill failed" }, { status: 502 });
  }
}
