import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { MarkdownArticle } from "@/components/content/MarkdownArticle";
import { getAllArticleParams, getArticle } from "@/lib/content";

type Params = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export async function generateStaticParams() {
  return getAllArticleParams();
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const article = await getArticle(slug, ["public", "shared"]);
  if (!article) return { title: "文章不存在 · A股超短大局观" };
  return {
    title: `${article.meta.title} · A股超短大局观`,
    description: article.meta.description || undefined,
  };
}

export default async function ArticlePage({ params }: Params) {
  const { slug } = await params;
  const article = await getArticle(slug, ["public", "shared"]);
  if (!article) notFound();

  const { meta, content } = article;

  return (
    <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-20">
      <Link href="/articles" className="text-xs text-inkMuted hover:text-ink">
        ← 返回文章列表
      </Link>

      <header className="mt-6 border-b border-line pb-6">
        <h1 className="text-3xl font-semibold tracking-tight text-ink">{meta.title}</h1>
        {meta.description ? (
          <p className="mt-3 text-sm leading-7 text-inkMuted">{meta.description}</p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-inkDim">
          <time dateTime={meta.updated || meta.date}>
            更新于 {meta.updated || meta.date}
          </time>
          {meta.tags.map((tag) => (
            <span key={tag} className="rounded-md bg-line px-2 py-0.5 text-inkMuted">
              {tag}
            </span>
          ))}
        </div>
      </header>

      <div className="mt-6">
        <MarkdownArticle content={content} />
      </div>
    </main>
  );
}
