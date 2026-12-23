const FEATURES = [
  {
    title: "市场题材",
    description: "以涨停原因组织题材线，集中查看当前状态、跟踪区间和当日涨停家数。",
    tag: "题材入口",
  },
  {
    title: "板块梯队",
    description: "按交易日展开同板块个股，保留连板与涨停形态，观察梯队如何接续或退潮。",
    tag: "跨日视图",
  },
  {
    title: "板块生命周期",
    description: "从题材点火开始跟踪，结合最高标回撤识别结束位置，保留每一轮完整上下文。",
    tag: "周期跟踪",
  },
  {
    title: "情绪周期",
    description: "在题材与梯队数据之上，进一步整理短线情绪阶段和市场切换线索。",
    tag: "路线图",
  },
];

export function FeatureGrid() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="max-w-2xl">
        <p className="text-xs font-medium text-accent">核心能力</p>
        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          不是孤立的涨停名单，而是连续的板块跟踪
        </h2>
      </div>
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {FEATURES.map((feature) => (
          <article
            key={feature.title}
            className="rounded-xl border border-line bg-surface/30 p-6 hover:border-lineStrong"
          >
            <p className="text-[11px] text-accent/80">{feature.tag}</p>
            <h3 className="mt-3 text-lg font-semibold text-ink">{feature.title}</h3>
            <p className="mt-3 text-sm leading-7 text-inkMuted">{feature.description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
