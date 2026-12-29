import { TrackedBoardsWorkbench } from "@/components/TrackedBoardsWorkbench";
import { loadTrackedBoardsPageData } from "@/lib/boards/queries";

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
  const data = await loadTrackedBoardsPageData();
  return (
    <section className="min-w-0">
      <TrackedBoardsWorkbench
        initialBoards={data.trackedBoards}
        initialStocks={data.trackedStocks}
        stockPricesByDay={data.stockPricesByDay}
        baseBoardStocks={data.boardStocks}
        initialMarks={data.initialMarks}
        initialStages={data.initialStages}
        initialStockOrder={data.initialStockOrder}
        userId={data.userId}
        focusBoardId={focusBoardId}
      />
    </section>
  );
}
