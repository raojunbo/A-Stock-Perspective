import { createAdminClient } from "@/lib/supabase/admin";
import type { BoardStockRecord } from "@/lib/types";

/**
 * 我的跟踪盘后同步（仅定时任务调用，service_role）：
 * - syncAllTrackedBoardStocks：把系统板块当日新增成员复制到所有未结束跟踪板块的股票表；
 * - readAllTrackedBoardStocks：读取所有未结束跟踪板块的 active 股票（含原板块已结束、手动股票），
 *   供当日行情同步使用。
 */

type ActiveTrackedBoardRow = {
  id: string;
};

type ActiveTrackedStockRow = {
  tracked_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
};

export async function syncAllTrackedBoardStocks(): Promise<void> {
  const client = createAdminClient();
  if (!client) return;
  try {
    const { error } = await client.rpc("sync_all_tracked_board_stocks");
    if (error) throw error;
  } catch (error) {
    console.warn(
      "[tracked-boards] 同步跟踪板块自动成员失败：",
      error instanceof Error ? error.message : error
    );
  }
}

/** 自动停止跟踪：连续 10 个交易日无新增自动股票的未结束跟踪板块 */
export async function autoEndInactiveTrackedBoards(
  cutoffDate: string
): Promise<number> {
  const client = createAdminClient();
  if (!client) return 0;
  try {
    const { data, error } = await client.rpc(
      "auto_end_inactive_tracked_boards",
      { p_cutoff_date: cutoffDate }
    );
    if (error) throw error;
    return typeof data === "number" ? data : 0;
  } catch (error) {
    console.warn(
      "[tracked-boards] 自动停止无新增跟踪板块失败：",
      error instanceof Error ? error.message : error
    );
    return 0;
  }
}

export async function readAllTrackedBoardStocks(): Promise<BoardStockRecord[]> {
  const client = createAdminClient();
  if (!client) return [];
  try {
    const { data: boardData, error: boardError } = await client
      .from("user_tracked_boards")
      .select("id")
      .eq("status", "active");
    if (boardError) throw boardError;
    const boardIds = ((boardData ?? []) as ActiveTrackedBoardRow[]).map((row) => row.id);
    if (boardIds.length === 0) return [];

    const stocks: BoardStockRecord[] = [];
    const PAGE_SIZE = 1000;
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from("user_tracked_board_stocks")
        .select("tracked_board_id, thscode, name, ticker, joined_date")
        .in("tracked_board_id", boardIds)
        .eq("status", "active")
        .order("tracked_board_id", { ascending: true })
        .order("thscode", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as ActiveTrackedStockRow[];
      for (const row of rows) {
        stocks.push({
          boardKey: row.tracked_board_id,
          thscode: row.thscode,
          name: row.name,
          ticker: row.ticker ?? row.thscode.split(".")[0],
          joinedDate: row.joined_date,
        });
      }
      if (rows.length < PAGE_SIZE) break;
    }
    return stocks;
  } catch (error) {
    console.warn(
      "[tracked-boards] 读取跟踪板块股票失败：",
      error instanceof Error ? error.message : error
    );
    return [];
  }
}
