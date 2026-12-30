"use server";

import {
  loadBoardsWorkspaceData,
  loadDiscoverMonthData,
  type BoardsWorkspaceData,
} from "@/lib/boards/queries";
import type { DiscoverMonthData } from "@/lib/boards/discover-month";
import { todayShanghaiDate } from "@/lib/notes/daily-notes";
import { loadNotesWorkspaceData, type NotesWorkspaceData } from "@/lib/notes/server";

/** 首次激活某个板块类 tab（发现/跟踪/盯盘）时现查最新数据 */
export async function loadBoardsTabDataAction(): Promise<BoardsWorkspaceData> {
  return await loadBoardsWorkspaceData();
}

/** 板块发现：按成组月份获取后台数据（默认当前月） */
export async function loadDiscoverMonthDataAction(
  month: string
): Promise<DiscoverMonthData> {
  return await loadDiscoverMonthData(month);
}

/** 首次激活每日复盘 tab 时现查最新数据（从其它 tab 切入使用今天日期） */
export async function loadNotesTabDataAction(): Promise<NotesWorkspaceData> {
  return await loadNotesWorkspaceData(todayShanghaiDate());
}
