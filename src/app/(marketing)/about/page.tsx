import Link from "next/link";
import { ContactSection } from "@/components/marketing/ContactSection";

const PRINCIPLES = [
  {
    title: "持续关注",
    description: "不只看单日涨跌，持续观察短线情绪周期、题材生命周期和板块发展变化。",
  },
  {
    title: "重视关系",
    description: "把板块与辨识度个股放在同一视图中，理解个股表现与板块周期之间的联系。",
  },
  {
    title: "保持克制",
    description: "聚焦复盘所需的信息与工具，不堆砌无关功能，不提供投资咨询或收益承诺。",
  },
];

export default function AboutPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20">
      <p className="text-xs font-medium text-accent">关于我们</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        让短线复盘拥有连续的大局观
      </h1>
      <p className="mt-6 max-w-2xl text-sm leading-8 text-inkMuted">
        A股短线大局观专注于短线情绪与板块周期的持续跟踪。我们希望通过题材、板块和辨识度个股之间的关系，帮助用户更清晰地理解市场变化，而不是停留在孤立的单日名单。
      </p>

      <section className="mt-12 rounded-xl border border-line bg-surface/30 p-6 sm:p-8">
        <h2 className="text-lg font-semibold text-ink">我们在做什么</h2>
        <p className="mt-4 text-sm leading-8 text-inkMuted">
          我们将市场题材作为关系入口，以板块梯队作为跨日跟踪视图，记录题材从出现、发展到结束的生命周期。通过连续的数据结构，让每一次复盘都能回到具体题材、具体板块和具体交易日。
        </p>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold text-ink">我们的产品原则</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          {PRINCIPLES.map((principle) => (
            <article key={principle.title} className="rounded-xl border border-line p-5">
              <h3 className="text-sm font-semibold text-ink">{principle.title}</h3>
              <p className="mt-3 text-xs leading-6 text-inkMuted">{principle.description}</p>
            </article>
          ))}
        </div>
      </section>

      <ContactSection />

      <div className="mt-10 flex flex-wrap gap-3">
        <Link
          href="/workbench"
          className="rounded-md bg-accent px-5 py-3 text-sm font-semibold text-onAccent hover:bg-accent/90"
        >
          进入工作台
        </Link>
        <Link
          href="/features"
          className="rounded-md border border-lineStrong px-5 py-3 text-sm text-ink hover:bg-surface"
        >
          查看复盘工具
        </Link>
      </div>
    </main>
  );
}
