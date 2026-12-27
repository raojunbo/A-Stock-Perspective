import Link from "next/link";
import type { Metadata } from "next";
import { listArticles } from "@/lib/content";

export const metadata: Metadata = { title: "文档 · A股超短大局观" };

export default async function WorkbenchDocsPage() {
  const articles = await listArticles(["workbench", "shared"]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-semibold text-ink">文档</h1>
        <p className="text-xs text-inkDim">开发计划与内部说明 · 登录后可见</p>
      </header>

      {articles.length === 0 ? (
        <p className="rounded-lg border border-line bg-canvas px-5 py-4 text-sm text-inkMuted">
          暂无文档。
        </p>
      ) : (
        <ul className="space-y-3">
          {articles.map((article) => (
            <li key={article.slug}>
              <Link
                href={`/workbench/docs/${article.slug}`}
                className="block rounded-lg border border-line bg-canvas px-5 py-4 transition-colors hover:border-lineStrong hover:bg-surface"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">{article.title}</h2>
                  <time className="text-[11px] text-inkDim" dateTime={article.updated || article.date}>
                    {article.updated || article.date}
                  </time>
                </div>
                {article.description ? (
                  <p className="mt-1.5 text-xs leading-6 text-inkMuted">{article.description}</p>
                ) : null}
                {article.tags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {article.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-line px-1.5 py-0.5 text-[11px] text-inkMuted"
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
    </div>
  );
}
