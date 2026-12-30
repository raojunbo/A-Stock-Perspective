import { WorkbenchTabs } from "@/components/workbench/WorkbenchTabs";
import { loadBoardsWorkspaceData } from "@/lib/boards/queries";

export const dynamic = "force-dynamic";

export default async function WatchPage() {
  // 盯盘范围来自板块跟踪：跟踪板块与其成员股票；未登录时由客户端读本地跟踪数据
  const boardsData = await loadBoardsWorkspaceData();
  return (
    <WorkbenchTabs
      initialTab="watch"
      boardsData={boardsData}
      notesData={null}
    />
  );
}
