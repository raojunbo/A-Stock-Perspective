import { promises as fs } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import type { ReactNode } from "react";

const PLAN_FILE = path.join(process.cwd(), "docs", "dev-plan.md");
const DEFAULT_PLAN = `# 开发计划

随手记录想法、待办与灵感。本文件用任意编辑器修改，保存后刷新页面即可看到最新内容。
`;

export const metadata: Metadata = { title: "开发计划 · A股超短大局观" };
export const dynamic = "force-dynamic";

/** 行内元素：**粗体** 与 \`行内代码\` */
function inline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={index}
          className="rounded bg-line px-1 py-0.5 text-[12px] text-amber-700 dark:text-amber-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

type ListItem = {
  text: string;
  ordered: boolean;
  task: boolean;
  done: boolean;
  indent: number;
};

const HEADING_CLASS: Record<number, string> = {
  1: "mt-5 text-base font-semibold text-ink",
  2: "mt-4 text-sm font-semibold text-ink",
  3: "mt-3 text-[13px] font-semibold text-ink",
};

/** 极简 markdown 渲染：标题 / 列表（含任务复选、两级缩进）/ 引用 / 分隔线 / 段落 */
function renderMarkdown(content: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  let list: ListItem[] = [];
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push(
        <p key={`p-${blocks.length}`} className="my-2 text-sm leading-6 text-inkMuted">
          {inline(paragraph.join(" "))}
        </p>
      );
      paragraph = [];
    }
  };

  const flushList = () => {
    if (list.length === 0) return;
    flushParagraph();
    blocks.push(
      <ul key={`l-${blocks.length}`} className="my-2 space-y-1.5">
        {list.map((item, index) => (
          <li
            key={index}
            className="flex gap-2 text-sm leading-6"
            style={{ paddingLeft: item.indent * 20 }}
          >
            <span className="w-5 shrink-0 select-none text-inkDim">
              {item.task ? (item.done ? "☑" : "☐") : item.ordered ? `${index + 1}.` : "•"}
            </span>
            <span className={item.done ? "text-inkMuted line-through" : "text-inkMuted"}>
              {inline(item.text)}
            </span>
          </li>
        ))}
      </ul>
    );
    list = [];
  };

  for (const rawLine of content.split("\n")) {
    const line = rawLine.replace(/\s+$/, "");
    if (line.trim().length === 0) {
      flushList();
      flushParagraph();
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      flushParagraph();
      const level = heading[1].length;
      blocks.push(
        <p key={`h-${blocks.length}`} className={HEADING_CLASS[level]}>
          {inline(heading[2])}
        </p>
      );
      continue;
    }

    if (/^(---+|\*\*\*+)$/.test(line.trim())) {
      flushList();
      flushParagraph();
      blocks.push(
        <hr key={`hr-${blocks.length}`} className="my-4 border-t border-line" />
      );
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushList();
      flushParagraph();
      blocks.push(
        <p
          key={`q-${blocks.length}`}
          className="my-2 border-l-2 border-line pl-3 text-[13px] leading-6 text-inkDim"
        >
          {inline(quote[1])}
        </p>
      );
      continue;
    }

    const bullet = /^(\s*)(?:([-*])|(\d+\.))\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      const task = /^\[( |x|X)\]\s*(.*)$/.exec(bullet[4]);
      list.push({
        text: task ? task[2] : bullet[4],
        ordered: Boolean(bullet[3]),
        task: Boolean(task),
        done: task ? task[1].toLowerCase() === "x" : false,
        indent: Math.min(Math.floor(bullet[1].length / 2), 2),
      });
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }
  flushList();
  flushParagraph();
  return blocks;
}

export default async function DevPlanPage() {
  let content: string;
  try {
    content = await fs.readFile(PLAN_FILE, "utf8");
  } catch {
    // 文档不存在：落一份默认模板，方便直接用编辑器打开
    try {
      await fs.mkdir(path.dirname(PLAN_FILE), { recursive: true });
      await fs.writeFile(PLAN_FILE, DEFAULT_PLAN, "utf8");
    } catch {
      // 写盘失败时仅展示模板
    }
    content = DEFAULT_PLAN;
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-semibold text-ink">开发计划</h1>
        <p className="text-xs text-inkDim">
          本地文档 docs/dev-plan.md · 用开发编辑器直接修改，保存后刷新页面生效
        </p>
      </header>
      <div className="rounded-lg border border-line bg-canvas px-5 py-4">
        {renderMarkdown(content)}
      </div>
    </div>
  );
}
