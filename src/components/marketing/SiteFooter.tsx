import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-line/80">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3 sm:px-6">
        <div>
          <p className="text-sm font-semibold text-ink">A-Stock Perspective</p>
          <p className="mt-3 max-w-xs text-xs leading-6 text-inkMuted">
            从题材到板块梯队，持续跟踪同板块、同个股的跨日变化。
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-ink">平台</p>
          <div className="mt-3 flex flex-col gap-2 text-xs text-inkMuted">
            <Link href="/features" className="hover:text-ink">复盘工具</Link>
            <Link href="/patterns" className="hover:text-ink">短线模式</Link>
            <Link href="/about" className="hover:text-ink">关于我们</Link>
            <Link href="/workbench" className="hover:text-ink">进入工作台</Link>
          </div>
        </div>
        <div>
          <p className="text-xs font-medium text-ink">联系与声明</p>
          <p className="mt-3 text-xs text-inkMuted">联系方式：待配置</p>
          <p className="mt-2 text-xs leading-5 text-inkDim">
            本平台仅提供数据整理与复盘工具，不构成任何投资咨询或收益承诺。
          </p>
        </div>
      </div>
      <div className="border-t border-line px-4 py-4 text-center text-[11px] text-inkDim">
        © 2026 A-Stock Short-Term Perspective · 备案信息占位
      </div>
    </footer>
  );
}
