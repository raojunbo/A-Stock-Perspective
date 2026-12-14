import { EchelonWorkbench } from "@/components/EchelonWorkbench";
import { TWO_MONTH_MOCK } from "@/lib/mock-generate";

export default function Home() {
  return (
    <main className="min-h-screen min-w-0 px-4 py-6 md:px-8">
      <header className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            A-Stock Short-Term Perspective
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            模拟数据 2026-06-01 ~ 08-31（共 {TWO_MONTH_MOCK.days.length}{" "}
            个交易日）· 扶摇 limit-up-pool 形态
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-zinc-500">
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-6 rounded bg-red-500/25" /> 涨
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-6 rounded bg-emerald-500/25" /> 跌
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-6 rounded bg-red-950 ring-1 ring-red-500/50" />{" "}
            涨停
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-6 rounded bg-emerald-950 ring-1 ring-emerald-600/50" />{" "}
            跌停
          </span>
        </div>
      </header>

      <EchelonWorkbench mock={TWO_MONTH_MOCK} />
    </main>
  );
}