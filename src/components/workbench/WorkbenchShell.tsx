"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { TimeRangeControl } from "@/components/workbench/TimeRangeControl";
import {
  pathnameToWorkbenchTab,
  switchWorkbenchTab,
  useActiveWorkbenchTab,
  type WorkbenchTabKey,
} from "@/lib/workbench-tabs";

const NAV_ITEMS: {
  tab: WorkbenchTabKey;
  href: string;
  label: string;
  description: string;
}[] = [
  { tab: "discover", href: "/workbench/discover", label: "板块发现", description: "全局板块观察与跟踪" },
  { tab: "tracked", href: "/workbench/tracked", label: "板块跟踪", description: "个人跟踪板块工作台" },
  { tab: "notes", href: "/workbench/notes", label: "每日复盘", description: "每日复盘文章与导出" },
  { tab: "watch", href: "/workbench/watch", label: "盯盘助手", description: "摸鱼盯盘小窗" },
];

type Props = {
  children: ReactNode;
  userEmail: string;
  isDevBypass?: boolean;
};

export function WorkbenchShell({
  children,
  userEmail,
  isDevBypass = false,
}: Props) {
  const pathname = usePathname();
  /** 保活容器挂载时为客户端激活 tab；在 profile / docs 等页面为 null */
  const activeTab = useActiveWorkbenchTab();
  const pathnameTab = pathnameToWorkbenchTab(pathname);
  const headerTab = activeTab ?? pathnameTab;

  return (
    <div className="min-h-screen bg-canvas lg:flex">
      <aside
        data-workbench-aside
        className="border-b border-line bg-canvas lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-40 lg:flex-col lg:border-b-0 lg:border-r"
      >
        <div className="px-4 py-5">
          <Link href="/" className="text-sm font-semibold tracking-tight text-ink">
            A股超短大局观
          </Link>
          <p className="mt-1 text-[11px] text-inkDim">短线情绪复盘工作台</p>
        </div>

        <nav className="flex gap-2 overflow-x-auto px-3 pb-3 lg:block lg:space-y-1 lg:overflow-visible lg:px-3 lg:pb-0">
          {NAV_ITEMS.map((item) => {
            const active = activeTab
              ? activeTab === item.tab
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={(event) => {
                  if (!activeTab) return;
                  event.preventDefault();
                  switchWorkbenchTab({ tab: item.tab });
                }}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 rounded-md px-3 py-2.5 transition-colors lg:block ${
                  active
                    ? "bg-amber-500/10 text-accent ring-1 ring-inset ring-amber-500/20"
                    : "text-inkMuted hover:bg-surface hover:text-ink"
                }`}
              >
                <span className="block text-sm font-medium">{item.label}</span>
                <span className="hidden text-[11px] text-inkMuted lg:mt-0.5 lg:block">
                  {item.description}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-line px-4 py-3 lg:mt-auto">
          <ThemeToggle />
        </div>

        <div className="border-t border-line px-3 py-3">
          <Link
            href="/workbench/profile"
            aria-current={pathname.startsWith("/workbench/profile") ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-md px-2 py-2 transition-colors ${
              pathname.startsWith("/workbench/profile")
                ? "bg-amber-500/10 ring-1 ring-inset ring-amber-500/20"
                : "hover:bg-surface"
            }`}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-line text-xs font-semibold text-ink">
              {isDevBypass ? "DEV" : userEmail.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs text-ink" title={userEmail}>
                {userEmail}
              </p>
              <p className="mt-0.5 text-[10px] text-inkDim">
                {isDevBypass ? "本地开发" : "个人信息"}
              </p>
            </div>
          </Link>
        </div>
      </aside>

      <div className="min-w-0 flex-1 lg:pl-40">
        <header
          data-workbench-header
          className="flex flex-col gap-2 border-b border-line/80 px-4 py-3 sm:h-16 sm:flex-row sm:items-center sm:justify-between sm:py-0 md:px-6"
        >
          <p className="text-sm font-medium text-ink">板块周期与短线情绪</p>
          {headerTab === "tracked" || headerTab === "discover" ? (
            <TimeRangeControl />
          ) : (
            <span className="text-[11px] text-inkDim">数据来源：同花顺扶摇 · 非投资建议</span>
          )}
        </header>
        <main className="min-w-0 px-4 py-5 md:px-6">{children}</main>
      </div>
    </div>
  );
}
