import { promises as fs } from "node:fs";
import path from "node:path";
import matter from "gray-matter";

export type ContentArea = "public" | "workbench" | "shared";

export type ArticleMeta = {
  slug: string;
  area: ContentArea;
  title: string;
  description: string;
  date: string;
  updated: string;
  tags: string[];
  draft: boolean;
  order: number;
};

export type Article = {
  meta: ArticleMeta;
  content: string;
};

const CONTENT_ROOT = path.join(process.cwd(), "content");
const IS_DEV = process.env.NODE_ENV !== "production";

function toDateString(value: unknown, fallback: Date): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  return fallback.toISOString().slice(0, 10);
}

async function readArticleFile(area: ContentArea, fileName: string): Promise<Article> {
  const slug = fileName.replace(/\.md$/, "");
  const filePath = path.join(CONTENT_ROOT, area, fileName);
  const [raw, stat] = await Promise.all([
    fs.readFile(filePath, "utf8"),
    fs.stat(filePath),
  ]);
  const { data, content } = matter(raw);

  const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : slug;
  if (IS_DEV) {
    if (!data.title) {
      console.warn(`[content] ${area}/${fileName} 缺少 title，已回退为文件名`);
    }
    if (!data.date) {
      console.warn(`[content] ${area}/${fileName} 缺少 date，已回退为文件修改时间`);
    }
  }

  const date = toDateString(data.date, stat.mtime);
  const updated = data.updated ? toDateString(data.updated, stat.mtime) : date;
  const tags = Array.isArray(data.tags)
    ? data.tags.map(String).filter(Boolean)
    : typeof data.tags === "string" && data.tags.trim()
      ? [data.tags.trim()]
      : [];
  const draft = data.draft === true;
  const order =
    typeof data.order === "number" && Number.isFinite(data.order) ? data.order : 0;
  const description =
    typeof data.description === "string" ? data.description.trim() : "";

  return {
    meta: { slug, area, title, description, date, updated, tags, draft, order },
    content: content.trim(),
  };
}

async function readArea(area: ContentArea): Promise<Article[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(path.join(CONTENT_ROOT, area));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const files = entries.filter((entry) => entry.endsWith(".md"));
  return Promise.all(files.map((file) => readArticleFile(area, file)));
}

function sortArticles(a: ArticleMeta, b: ArticleMeta): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  if (a.order !== b.order) return a.order - b.order;
  return a.title.localeCompare(b.title, "zh-CN");
}

/** 读取指定分区文章元数据，按分区顺序去重，过滤草稿并排序 */
export async function listArticles(areas: ContentArea[]): Promise<ArticleMeta[]> {
  const areaArticles = await Promise.all(areas.map((area) => readArea(area)));
  const seen = new Set<string>();
  const metas: ArticleMeta[] = [];

  for (const article of areaArticles.flat()) {
    const { meta } = article;
    if (!IS_DEV && meta.draft) continue;
    if (seen.has(meta.slug)) {
      if (IS_DEV) {
        console.warn(`[content] 文章 slug 重复：${meta.slug}，已忽略 ${meta.area} 下的文件`);
      }
      continue;
    }
    seen.add(meta.slug);
    metas.push(meta);
  }

  return metas.sort(sortArticles);
}

/** 在指定分区中按 slug 读取文章，找不到或生产环境草稿返回 null */
export async function getArticle(
  slug: string,
  areas: ContentArea[]
): Promise<Article | null> {
  for (const area of areas) {
    const articles = await readArea(area);
    const found = articles.find((article) => article.meta.slug === slug);
    if (found) {
      if (!IS_DEV && found.meta.draft) return null;
      return found;
    }
  }
  return null;
}

/** 官网公开可访问的文章 slug 列表 */
export async function getAllArticleParams(): Promise<{ slug: string }[]> {
  const metas = await listArticles(["public", "shared"]);
  return metas.map((meta) => ({ slug: meta.slug }));
}
