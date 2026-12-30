import { WorkbenchTabs } from "@/components/workbench/WorkbenchTabs";
import { loadBoardsWorkspaceData } from "@/lib/boards/queries";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ board?: string | string[] }>;
};

export default async function TrackedBoardsPage({ searchParams }: Props) {
  const { board: boardParam } = await searchParams;
  const focusBoardId =
    typeof boardParam === "string" && boardParam.trim()
      ? boardParam.trim()
      : undefined;
  const boardsData = await loadBoardsWorkspaceData();
  return (
    <WorkbenchTabs
      initialTab="tracked"
      boardsData={boardsData}
      notesData={null}
      focusBoardId={focusBoardId}
    />
  );
}
