const STORY_STEPS = [
  { step: "01", title: "发现题材", text: "从涨停原因聚合出值得持续观察的板块线。" },
  { step: "02", title: "跟踪梯队", text: "把同板块个股放回连续交易日，观察高度与接续。" },
  { step: "03", title: "复盘周期", text: "结合生命周期起止，回看点火、扩散与退潮过程。" },
];

export function DataStory() {
  return (
    <section className="border-y border-line/70 bg-surface/20">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <p className="text-xs font-medium text-accent">数据故事</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              一条题材线，一段完整的周期证据
            </h2>
            <p className="mt-5 text-sm leading-7 text-inkMuted">
              单日的强不代表持续，单票的高也不等于板块共振。把题材、个股与日期连起来，才能看见短线情绪真正的变化路径。
            </p>
            <p className="mt-4 text-[11px] text-inkDim">以下为结构示意，非实时市场统计。</p>
          </div>
          <div className="rounded-xl border border-line bg-canvas p-5 sm:p-7">
            {STORY_STEPS.map((item, index) => (
              <div key={item.step} className="relative flex gap-4 pb-7 last:pb-0">
                {index < STORY_STEPS.length - 1 ? (
                  <span className="absolute left-[15px] top-9 h-[calc(100%-1rem)] w-px bg-line" />
                ) : null}
                <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-[10px] text-accent">
                  {item.step}
                </span>
                <div>
                  <h3 className="text-sm font-medium text-ink">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-6 text-inkMuted">{item.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
