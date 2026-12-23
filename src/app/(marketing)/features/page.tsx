import Link from "next/link";

const SECTIONS = [
  {
    title: "市场题材：找到值得跟踪的板块线",
    description: "按涨停原因归并题材，查看每轮生命周期的状态、起止日和最近交易日涨停家数。点击题材即可进入对应的梯队视图。",
  },
  {
    title: "板块梯队：把个股放回连续日期",
    description: "顶行是交易日，下方按题材组织个股梯队。保留连板高度、涨停形态与折叠交互，并支持横向滚动查看完整时间窗口。",
  },
  {
    title: "生命周期：保留点火到结束的上下文",
    description: "题材首次出现有效涨停后开始跟踪；最高标从阶段高点回撤达到规则阈值时结束。相同题材再次点火会形成新一轮生命周期。",
  },
  {
    title: "时间范围：在同一份数据上切换观察窗口",
    description: "最近两周、一个月、两个月、三个月及全部日期均来自同一份数据，只改变可见窗口，不重算或改写历史生命周期。",
  },
];

export default function FeaturesPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20">
      <p className="text-xs font-medium text-accent">功能介绍</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        围绕板块周期组织的复盘工具
      </h1>
      <p className="mt-5 max-w-2xl text-sm leading-7 text-inkMuted">
        首期聚焦市场题材与板块梯队，不叠加无关资讯和选股功能，让题材关系与跨日证据保持清晰。
      </p>

      <div className="mt-12 space-y-4">
        {SECTIONS.map((section, index) => (
          <section key={section.title} className="rounded-xl border border-line bg-surface/30 p-6">
            <p className="text-[11px] text-inkDim">0{index + 1}</p>
            <h2 className="mt-2 text-lg font-semibold text-ink">{section.title}</h2>
            <p className="mt-3 text-sm leading-7 text-inkMuted">{section.description}</p>
          </section>
        ))}
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <Link
          href="/workbench"
          className="rounded-md bg-accent px-5 py-3 text-sm font-semibold text-onAccent hover:bg-accent/90"
        >
          进入工作台
        </Link>
        <Link
          href="/"
          className="rounded-md border border-lineStrong px-5 py-3 text-sm text-ink hover:bg-surface"
        >
          返回首页
        </Link>
      </div>
    </main>
  );
}
