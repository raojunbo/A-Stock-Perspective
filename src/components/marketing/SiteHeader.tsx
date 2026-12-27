"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

type Props = {
  userEmail?: string;
};

export function SiteHeader({ userEmail }: Props) {
  const pathname = usePathname();

  return (
    <header className="fixed inset-x-0 top-0 z-40 border-b border-line/80 bg-canvas/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-6">
          <Link href="/" className="shrink-0 text-sm font-semibold tracking-tight text-ink">
            A股超短大局观
          </Link>
          <nav className="hidden items-center gap-5 text-xs sm:flex">
            <Link
              href="/features"
              className={pathname === "/features" ? "text-accent" : "text-inkMuted hover:text-ink"}
            >
              龙头战法复盘工具
            </Link>
            <Link
              href="/patterns"
              className={pathname === "/patterns" ? "text-accent" : "text-inkMuted hover:text-ink"}
            >
              龙头战法模式
            </Link>
            <Link
              href="/articles"
              className={
                pathname.startsWith("/articles")
                  ? "text-accent"
                  : "text-inkMuted hover:text-ink"
              }
            >
              文章
            </Link>
            <Link
              href="/about"
              className={pathname === "/about" ? "text-accent" : "text-inkMuted hover:text-ink"}
            >
              关于我们
            </Link>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <ThemeToggle />
          {userEmail ? (
            <span className="hidden items-center gap-2 text-xs text-inkMuted md:flex" title={userEmail}>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-line font-medium text-ink">
                {userEmail.slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-40 truncate">{userEmail}</span>
            </span>
          ) : (
            <Link href="/login" className="px-2 py-2 text-xs text-inkMuted hover:text-ink">
              登录
            </Link>
          )}
          <Link
            href="/workbench"
            className="rounded-md bg-accent px-3 py-2 text-xs font-semibold text-onAccent hover:bg-accent/90 sm:px-4"
          >
            进入工作台
          </Link>
        </div>
      </div>
    </header>
  );
}
