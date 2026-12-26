import { createAdminClient } from "@/lib/supabase/admin";
import type { BoardRegistry, BoardStockRecord } from "@/lib/types";

type CustomBoardRow = {
  id: string;
  board_key: string;
  member_board_keys: string[] | null;
};

type CustomBoardStockRow = {
  custom_board_id: string;
  thscode: string;
  name: string;
  ticker: string | null;
  joined_date: string;
};

/**
 * 每日按成员板块当前跟踪池全量重建所有用户自定义板块的 member 股票（DB 函数保留 manual 行）。
 * 失败只告警，不阻断盘后主流程。
 */
export async function syncAllCustomBoardMemberStocks(): Promise<void> {
  const client = createAdminClient();
  if (!client) return;
  try {
    const { error } = await client.rpc("sync_all_custom_board_member_stocks");
    if (error) throw error;
  } catch (error) {
    console.warn(
      "[custom-boards] 同步自定义板块成员股票失败：",
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * 读取活跃自定义板块的全部股票（含手动股票），用于盘后行情同步：
 * 自定义板块存在任一成员仍在跟踪时视为活跃。
 */
export async function readActiveCustomBoardStocks(input: {
  registry: BoardRegistry;
  latestDate: string;
}): Promise<BoardStockRecord[]> {
  const client = createAdminClient();
  if (!client) return [];
  try {
    const { data: boardData, error: boardError } = await client
      .from("user_custom_boards")
      .select("id, board_key, member_board_keys");
    if (boardError) throw boardError;

    const activeBoards = ((boardData ?? []) as CustomBoardRow[]).filter((board) => {
      const members = Array.isArray(board.member_board_keys)
        ? board.member_board_keys
        : [];
      return members.some((key) => {
        const record = input.registry[key];
        return (
          record &&
          (record.endDate === null || record.endDate >= input.latestDate)
        );
      });
    });
    if (activeBoards.length === 0) return [];

    const boardById = new Map(activeBoards.map((board) => [board.id, board]));
    const ids = activeBoards.map((board) => board.id);
    const stocks: BoardStockRecord[] = [];
    const PAGE_SIZE = 1000;
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await client
        .from("user_custom_board_stocks")
        .select("custom_board_id, thscode, name, ticker, joined_date")
        .in("custom_board_id", ids)
        .order("custom_board_id", { ascending: true })
        .order("thscode", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as CustomBoardStockRow[];
      for (const row of rows) {
        const board = boardById.get(row.custom_board_id);
        if (!board) continue;
        stocks.push({
          boardKey: board.board_key,
          thscode: row.thscode,
          name: row.name,
          ticker: row.ticker ?? "",
          joinedDate: row.joined_date,
        });
      }
      if (rows.length < PAGE_SIZE) break;
    }
    return stocks;
  } catch (error) {
    console.warn(
      "[custom-boards] 读取活跃自定义板块股票失败：",
      error instanceof Error ? error.message : error
    );
    return [];
  }
}