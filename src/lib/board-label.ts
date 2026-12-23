import type { BoardMetaSummary, BoardRecord } from "./types";

/** 板块实例展示名：分词名 · 创建日期（同名实例按创建日期区分） */
export function formatBoardLabel(
  board: Pick<BoardRecord, "name" | "startDate"> | Pick<BoardMetaSummary, "name" | "startDate"> | null | undefined
): string {
  if (!board) return "";
  return `${board.name} · ${board.startDate}`;
}

/** 网格/标记统一使用的板块实例行 key 前缀 */
export function boardRowId(boardKey: string, thscode: string): string {
  return `${boardKey}|${thscode}`;
}
