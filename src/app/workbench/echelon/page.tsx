import { EchelonWorkbench } from "@/components/EchelonWorkbench";
import { loadBoardPageData } from "@/lib/boards/queries";
import { getWorkbenchData } from "@/lib/fuyao/market-data";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ theme?: string | string[] }>;
};

export default async function EchelonPage({ searchParams }: Props) {
  const { theme: themeParam } = await searchParams;
  const theme = typeof themeParam === "string" ? themeParam.trim() : "";
  const { snapshot, source } = await getWorkbenchData();
  if (source.kind === "error") {
    return (
      <section className="rounded-lg border border-dashed border-line px-6 py-16 text-center">
        <p className="text-sm text-ink">同花顺数据不可用</p>
        <p className="mt-2 text-xs text-inkDim">{source.error}</p>
      </section>
    );
  }
  const datesKey = snapshot.days.map((day) => day.date).join(",");
  const boardData = await loadBoardPageData(datesKey);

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
      />
    </section>
  );
}
