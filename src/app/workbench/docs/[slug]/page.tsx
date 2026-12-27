import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { MarkdownArticle } from "@/components/content/MarkdownArticle";
import { getArticle } from "@/lib/content";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const article = await getArticle(slug, ["workbench", "shared"]);
  if (!article) return { title: "文档不存在 · A股超短大局观" };
  return {
    title: `${article.meta.title} · A股超短大局观`,
    description: article.meta.description || undefined,
  };
}

export default async function WorkbenchDocPage({ params }: Params) {
  const { slug } = await params;
  const article = await getArticle(slug, ["workbench", "shared"]);
  if (!article) notFound();

  const { meta, content } = article;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Link href="/workbench/docs" className="text-xs text-inkMuted hover:text-ink">
        ← 返回文档列表
      </Link>

      <header className="flex flex-col gap-2 border-b border-line pb-4">
        <h1 className="text-base font-semibold text-ink">{meta.title}</h1>
        {meta.description ? (
          <p className="text-xs leading-6 text-inkMuted">{meta.description}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-inkDim">
          <time dateTime={meta.updated || meta.date}>
            更新于 {meta.updated || meta.date}
          </time>
          {meta.tags.map((tag) => (
            <span key={tag} className="rounded bg-line px-1.5 py-0.5 text-inkMuted">
              {tag}
            </span>
          ))}
        </div>
      </header>

      <div className="rounded-lg border border-line bg-canvas px-5 py-4">
        <MarkdownArticle content={content} />
      </div>
    </div>
  );
}
