import { WorkbenchTabs } from "@/components/workbench/WorkbenchTabs";
import { loadBoardsWorkspaceData } from "@/lib/boards/queries";

export const dynamic = "force-dynamic";

export default async function BoardDiscoveryPage() {
  const boardsData = await loadBoardsWorkspaceData();
  return (
    <WorkbenchTabs
      initialTab="discover"
      boardsData={boardsData}
      notesData={null}
    />
  );
}
