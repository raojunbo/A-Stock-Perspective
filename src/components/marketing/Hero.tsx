import Link from "next/link";

export function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-line/70">
      <div className="pointer-events-none absolute left-1/2 top-0 h-80 w-80 -translate-x-1/2 rounded-full bg-amber-500/10 blur-3xl" />
      <div className="relative mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-28">
        <div className="max-w-3xl">
          <p className="text-xs font-medium tracking-[0.2em] text-accent">板块周期 · 跨日复盘</p>
          <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight text-ink sm:text-6xl">
            A股短线大局观
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-8 text-inkMuted sm:text-lg">
            持续关注短线情绪周期、题材生命周期演变、板块发展周期变化、板块与辨识度个股关系。
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/workbench"
              className="rounded-md bg-accent px-5 py-3 text-sm font-semibold text-onAccent hover:bg-accent/90"
            >
              进入工作台
            </Link>
            <Link
              href="/features"
              className="rounded-md border border-lineStrong px-5 py-3 text-sm font-medium text-ink hover:border-inkDim hover:bg-surface"
            >
              了解功能
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
