import type { Metadata } from "next";
import { WorkbenchTabs } from "@/components/workbench/WorkbenchTabs";
import {
  loadNotesWorkspaceData,
  resolveInitialNoteDate,
} from "@/lib/notes/server";

export const metadata: Metadata = { title: "每日复盘 · A股超短大局观" };

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ date?: string | string[] }>;
};

export default async function WorkbenchNotesPage({ searchParams }: Props) {
  const { date: dateParam } = await searchParams;
  const initialDate = resolveInitialNoteDate(dateParam);
  const notesData = await loadNotesWorkspaceData(initialDate);
  return (
    <WorkbenchTabs
      initialTab="notes"
      boardsData={null}
      notesData={notesData}
    />
  );
}
