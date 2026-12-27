import Link from "next/link";
import type { Metadata } from "next";
import { listArticles } from "@/lib/content";

export const metadata: Metadata = { title: "文章 · A股超短大局观" };

export default async function ArticlesPage() {
  const articles = await listArticles(["public", "shared"]);

  return (
    <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20">
      <p className="text-xs font-medium text-accent">文章</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        复盘札记与方法沉淀
      </h1>
      <p className="mt-5 max-w-2xl text-sm leading-8 text-inkMuted">
        记录短线情绪、板块周期与交易模式的理解，随复盘持续更新。
      </p>

      {articles.length === 0 ? (
        <p className="mt-12 rounded-xl border border-line bg-surface/30 p-6 text-sm text-inkMuted">
          暂无文章。
        </p>
      ) : (
        <ul className="mt-12 space-y-4">
          {articles.map((article) => (
            <li key={article.slug}>
              <Link
                href={`/articles/${article.slug}`}
                className="block rounded-xl border border-line bg-surface/30 p-6 transition-colors hover:border-lineStrong hover:bg-surface/60"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold text-ink">{article.title}</h2>
                  <time className="text-xs text-inkDim" dateTime={article.updated || article.date}>
                    {article.updated || article.date}
                  </time>
                </div>
                {article.description ? (
                  <p className="mt-2 text-sm leading-7 text-inkMuted">{article.description}</p>
                ) : null}
                {article.tags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {article.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-line px-2 py-0.5 text-[11px] text-inkMuted"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
