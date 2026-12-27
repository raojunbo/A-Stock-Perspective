import { EchelonWorkbench } from "@/components/EchelonWorkbench";
import { buildSnapshotFromBoardData } from "@/lib/board-snapshot";
import { loadBoardPageData } from "@/lib/boards/queries";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ theme?: string | string[] }>;
};

export default async function EchelonPage({ searchParams }: Props) {
  const { theme: themeParam } = await searchParams;
  const theme = typeof themeParam === "string" ? themeParam.trim() : "";

  // 定时任务已把板块实例 / 跟踪成员 / 每日行情入库，页面只读库并现算快照
  const boardData = await loadBoardPageData();
  const snapshot = buildSnapshotFromBoardData({
    registry: boardData.registry,
    boardStocks: boardData.boardStocks,
    stockPricesByDay: boardData.stockPricesByDay,
  });

  if (snapshot.days.length === 0) {
    return (
      <section className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
        <p className="text-sm text-ink">暂无盘后数据</p>
        <p className="mt-2 text-xs text-inkDim">
          请等待定时任务（/api/cron/daily）完成抓取与入库
        </p>
      </section>
    );
  }

  // 行情整份传给客户端：用户合并板块后要按合并口径用同一份行情重算快照
  return (
    <section className="min-w-0">
      <EchelonWorkbench
        snapshot={snapshot}
        theme={theme || undefined}
        boardStocks={boardData.boardStocks}
        boardRegistry={boardData.registry}
        stockPricesByDay={boardData.stockPricesByDay}
        initialMarks={boardData.initialMarks}
        autoMarks={boardData.autoMarks}
        marksUserId={boardData.marksUserId}
        initialMerges={boardData.merges}
        initialCustomBoards={boardData.customBoards}
        initialCustomBoardStocks={boardData.customBoardStocks}
        initialFavorites={boardData.favoriteKeys}
        initialMainlineBoardKey={boardData.mainlineBoardKey}
        initialStockOrder={boardData.stockOrder}
        initialStages={boardData.cycleStages}
      />
    </section>
  );
}
