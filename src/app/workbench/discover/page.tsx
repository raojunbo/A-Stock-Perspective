import { BoardDiscoveryWorkbench } from "@/components/BoardDiscoveryWorkbench";
import { loadBoardDiscoveryPageData } from "@/lib/boards/queries";

export const dynamic = "force-dynamic";

export default async function BoardDiscoveryPage() {
  const data = await loadBoardDiscoveryPageData();
  return (
    <section className="min-w-0">
      <BoardDiscoveryWorkbench
        registry={data.registry}
        boardStocks={data.boardStocks}
        stockPricesByDay={data.stockPricesByDay}
        trackedSourceBoardKeys={data.trackedSourceBoardKeys}
        trackedBoardIdBySource={data.trackedBoardIdBySource}
        userId={data.userId}
      />
    </section>
  );
}
