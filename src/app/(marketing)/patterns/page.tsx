const PATTERN_GROUPS = [
  {
    title: "情绪流",
    description: "围绕连板、分歧、修复与反抽等短线情绪变化，观察龙头在不同情绪阶段的表现。",
    patterns: [
      {
        title: "龙头连板接力",
        description: "观察板块核心龙头在连续涨停过程中的承接与接力，重点关注连板高度、换手表现、板块共振和短线情绪的持续性。",
      },
      {
        title: "龙头首阴企稳低吸",
        description: "龙头连板后首次收阴，观察其在关键位置能否止跌企稳，以及成交、板块跟随和资金承接是否趋于稳定。",
      },
      {
        title: "龙头首阴反包板",
        description: "龙头首阴后快速转强，以涨停反包修复前一交易日阴线，重点观察修复力度、主动性和题材共振。",
      },
      {
        title: "龙头5日线低吸",
        description: "上升趋势中的龙头回踩5日均线附近时，观察均线支撑、成交变化和板块趋势，判断是否出现企稳迹象。",
      },
      {
        title: "龙回头（高位横盘换手板）",
        description: "龙头在高位横盘整理并充分换手后再次涨停，重点观察整理期间的承接、筹码交换和二次启动强度。",
      },
      {
        title: "龙头卡位型套利",
        description: "同题材内部在龙头分歧时出现强度切换，观察其他辨识度个股能否取得领涨地位，以及这种切换是否得到板块响应。",
      },
      {
        title: "龙头下跌反抽套利",
        description: "龙头经历明显调整后出现技术性反抽，重点区分短线修复与下跌中继，观察反抽持续性、量能和板块配合。",
      },
    ],
  },
  {
    title: "趋势主升",
    description: "围绕趋势突破与回踩确认，观察龙头在主升阶段的持续性、承接和板块配合。",
    patterns: [
      {
        title: "新高",
        description: "观察龙头在上升趋势中突破阶段高点或历史高点，重点关注突破有效性、成交变化、板块共振和后续持续性。",
      },
      {
        title: "新高回踩",
        description: "龙头创出新高后回踩原突破位置或短期均线，观察回踩过程中的承接与企稳表现，区分正常整理和突破失败。",
      },
    ],
  },
];

export default function PatternsPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="max-w-3xl">
        <p className="text-xs font-medium text-accent">龙头战法模式</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
          龙头模式的分支
        </h1>
        <p className="mt-5 text-sm leading-8 text-inkMuted">
          龙头模式整体分为情绪流与趋势主升两大类，围绕题材中辨识度较高、领涨特征较强的个股展开。不同阶段需要结合板块周期、市场情绪、个股位置与成交表现进行复盘。
        </p>
        <p className="mt-3 text-xs leading-6 text-inkDim">
          以下内容仅用于常见短线模式的复盘知识整理，不构成投资建议或收益承诺。
        </p>
      </div>

      <div className="mt-12 space-y-12">
        {PATTERN_GROUPS.map((group) => (
          <section key={group.title}>
            <div className="border-b border-line pb-5">
              <h2 className="text-2xl font-semibold text-ink">{group.title}</h2>
              <p className="mt-2 text-sm leading-7 text-inkMuted">{group.description}</p>
            </div>
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              {group.patterns.map((pattern, index) => (
                <article
                  key={pattern.title}
                  className="rounded-xl border border-line bg-surface/30 p-6"
                >
                  <p className="text-[11px] font-medium text-accent/80">
                    {String(index + 1).padStart(2, "0")}
                  </p>
                  <h3 className="mt-3 text-lg font-semibold text-ink">{pattern.title}</h3>
                  <p className="mt-3 text-sm leading-7 text-inkMuted">{pattern.description}</p>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
