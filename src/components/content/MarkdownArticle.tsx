import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type Props = {
  content: string;
};

const LINK_CLASS = "text-accent underline underline-offset-2 hover:opacity-80";

const components: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-8 text-2xl font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-7 text-lg font-semibold text-ink first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-6 text-base font-semibold text-ink">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="mb-2 mt-5 text-sm font-semibold text-ink">{children}</h4>
  ),
  p: ({ children }) => (
    <p className="my-3 text-sm leading-7 text-inkMuted first:mt-0">{children}</p>
  ),
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  ul: ({ className, children }) => {
    const isTaskList = className?.includes("contains-task-list");
    return (
      <ul
        className={
          isTaskList
            ? "my-3 list-none space-y-1.5 pl-0 text-sm leading-7 text-inkMuted"
            : "my-3 list-disc space-y-1.5 pl-5 text-sm leading-7 text-inkMuted"
        }
      >
        {children}
      </ul>
    );
  },
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1.5 pl-5 text-sm leading-7 text-inkMuted">
      {children}
    </ol>
  ),
  li: ({ className, children }) => {
    const isTaskItem = className?.includes("task-list-item");
    return (
      <li
        className={
          isTaskItem ? "flex items-start gap-2 pl-0 [&>p]:my-0" : "pl-1 marker:text-inkDim"
        }
      >
        {children}
      </li>
    );
  },
  input: ({ type, checked }) =>
    type === "checkbox" ? (
      <input
        type="checkbox"
        checked={Boolean(checked)}
        readOnly
        disabled
        className="mt-1.5 h-3.5 w-3.5 shrink-0 accent-amber-600"
      />
    ) : null,
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-2 border-line pl-3 text-[13px] leading-6 text-inkDim [&>p]:my-1">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-6 border-t border-line" />,
  a: ({ href, children }) => {
    const url = typeof href === "string" ? href : "";
    if (url.startsWith("/") || url.startsWith("#")) {
      return (
        <Link href={url} className={LINK_CLASS}>
          {children}
        </Link>
      );
    }
    return (
      <a href={url} target="_blank" rel="noreferrer" className={LINK_CLASS}>
        {children}
      </a>
    );
  },
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-lg border border-line bg-surface p-4">
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    const text = String(children ?? "");
    if (className?.includes("language-") || text.includes("\n")) {
      return (
        <code className="font-mono text-[13px] leading-6 text-ink">{children}</code>
      );
    }
    return (
      <code className="rounded bg-line px-1 py-0.5 text-[12px] text-amber-700 dark:text-amber-300">
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-line bg-surface px-3 py-2 text-left font-semibold text-ink">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-line px-3 py-2 text-inkMuted">{children}</td>
  ),
  img: ({ src, alt, title }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={typeof src === "string" ? src : undefined}
      alt={alt ?? ""}
      title={title}
      className="my-4 max-w-full rounded-lg border border-line"
    />
  ),
};

export function MarkdownArticle({ content }: Props) {
  return (
    <article>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </article>
  );
}
