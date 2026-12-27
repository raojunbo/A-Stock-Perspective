# Markdown 文章内容管理方案

## Summary

为后续大量 Markdown 文章建立统一的内容仓与读取/渲染基础设施，按目录区分展示范围：

- 内容唯一来源为仓库内 `content/` 目录下的 Markdown 文件，用编辑器 / Git 管理，提交部署后生效，不引入数据库和后台编辑器。
- 通过目录分区控制可见范围：`content/public/` 仅官网展示，`content/workbench/` 仅登录后的工作台展示，`content/shared/` 两边都展示。
- 提取统一的文章发现、解析、渲染模块，替换当前 `dev-plan` 页面里手写的极简 Markdown 渲染器。
- 官网新增 `/articles` 列表与 `/articles/[slug]` 详情；工作台新增 `/workbench/docs` 列表与 `/workbench/docs/[slug]` 详情；现有开发计划迁移为 `content/workbench/dev-plan.md`。

## Current State Analysis

- `src/app/workbench/dev-plan/page.tsx` 直接 `fs.readFile` 读取固定的 `docs/dev-plan.md`，内置一套只支持标题、列表、任务项、引用、分隔线的极简解析器，缺少表格、代码块、链接、图片等能力；文件不存在时还会在运行时写盘落默认模板。
- `docs/dev-plan.md` 是当前唯一的 Markdown 内容，`docs/` 下无其他文件。
- 官网路由位于 `src/app/(marketing)/`（`/`、`/features`、`/patterns`、`/about`），导航在 `src/components/marketing/SiteHeader.tsx`；工作台导航在 `src/components/workbench/WorkbenchShell.tsx` 的 `NAV_ITEMS`，当前包含 `开发计划 → /workbench/dev-plan`。
- `src/middleware.ts` 仅保护 `/workbench/:path*`，官网公开可访问；`WorkbenchLayout` 为 `force-dynamic` 并校验登录。
- 项目未安装任何 Markdown 解析/渲染依赖；`next.config.ts` 为空；配色通过 `globals.css` 的语义 token（`canvas/surface/line/ink/inkMuted/inkDim/accent`）与 Tailwind 扩展提供。
- 部署目标为 Vercel（`vercel.json`），工作台页面为运行时动态渲染，直接 `fs` 读取的内容目录需要显式告诉 Next 纳入服务端产物。

## Proposed Changes

### 1. 内容目录与文件规范

新增仓库根目录 `content/`：

```
content/
  public/       # 官网公开：/articles 可见
  workbench/    # 工作台内部：仅登录后 /workbench/docs 可见
  shared/       # 两边都展示
```

- 文章平铺在各分区目录内，不建子目录；文件名即 slug，使用小写英文/数字/连字符（如 `dev-plan.md`），slug 由文件名去掉 `.md` 得到，不在 front matter 中重复声明。
- 约定 slug 全库唯一；读取时若发现重复，按分区声明顺序取第一个并在开发环境 `console.warn`。
- front matter 使用 YAML，字段如下：

  ```yaml
  ---
  title: 开发计划
  description: 想法与待办记录
  date: 2026-12-27
  updated: 2026-12-27
  tags: [开发计划]
  draft: false
  order: 10
  ---
  ```

  - 必填：`title`、`date`（`YYYY-MM-DD`）。
  - 可选：`description`、`updated`、`tags`、`draft`（默认 `false`）、`order`（同日期排序权重，数字越小越靠前，默认 `0`）。
  - 容错：`title` 缺失回退为文件名，`date` 缺失回退为文件 mtime，并在开发环境 `console.warn`，避免单个文件格式问题导致整站构建失败。
  - `draft: true` 仅在非生产环境可见；生产环境列表隐藏且详情返回 404。
- 图片等静态资源放 `public/images/...`，文章内使用 `/images/...` 绝对路径引用。
- 在根 `README.md` 增加「内容管理」小节，说明目录分区、命名规则、front matter 字段、新增文章流程（新建 md 文件 → 提交部署）与图片存放位置。

### 2. 内容读取模块

新增 `src/lib/content.ts`（服务端专用）：

- 类型：
  - `ContentArea = "public" | "workbench" | "shared"`
  - `ArticleMeta = { slug, area, title, description, date, updated, tags, draft, order }`
  - `Article = { meta: ArticleMeta; content: string }`
- 函数：
  - `listArticles(areas: ContentArea[]): Promise<ArticleMeta[]>`：读取指定分区所有 `.md`，解析 front matter，过滤 `draft`，按 `date` 倒序、`order` 升序、`title` 中文顺序稳定排序，只返回元数据。
  - `getArticle(slug: string, areas: ContentArea[]): Promise<Article | null>`：按 slug 在指定分区中查找，返回元数据与正文；找不到返回 `null`。
  - `getAllArticleParams(): Promise<{ slug: string }[]>`：汇总公开可访问（`public` + `shared`）的文章 slug，供官网静态生成。
- 路径根为 `path.join(process.cwd(), "content")`，仅读取分区目录，不递归 `content/` 根下的其他文件。
- front matter 解析引入 `gray-matter`；正文原样返回，由渲染组件处理。

### 3. 统一 Markdown 渲染组件

新增 `src/components/content/MarkdownArticle.tsx`（服务端组件）：

- 引入 `react-markdown` + `remark-gfm`，支持 GFM 表格、任务列表、删除线、自动链接以及标题、列表、引用、代码块、行内代码、图片、分隔线。
- 通过 `components` 映射逐元素指定 Tailwind 类名，复用现有语义 token（正文 `text-inkMuted`、标题 `text-ink`、边框 `border-line`、行内代码/强调用 `bg-line` 与 `amber` 强调色），与官网和工作台现有排版一致，不引入 `@tailwindcss/typography`。
- 站内相对链接使用 Next `Link` 渲染，外部链接 `target="_blank" rel="noreferrer"`；图片自适应宽度并加圆角边框。
- 该组件只负责正文渲染，卡片列表与页面外壳由各路由自行实现。

### 4. 官网文章路由

- 新增 `src/app/(marketing)/articles/page.tsx`：
  - 固定标题「文章」，调用 `listArticles(["public", "shared"])`。
  - 卡片列表展示标题、`description`、日期（有 `updated` 显示更新日期）、`tags`，整卡链接到 `/articles/[slug]`；无文章时展示空状态。
  - 沿用官网 `max-w-4xl`/`max-w-6xl` 容器与圆角边框卡片风格。
- 新增 `src/app/(marketing)/articles/[slug]/page.tsx`：
  - `generateStaticParams` 调用 `getAllArticleParams()`；`export const dynamicParams = false`，确保工作台专属文章无法通过官网路径访问。
  - `generateMetadata` 使用文章标题与描述；`getArticle(slug, ["public", "shared"])` 无结果时调用 `notFound()`。
  - 页面由 `MarkdownArticle` 渲染正文，展示标题、日期与标签，提供返回 `/articles` 的链接。
- 修改 `src/components/marketing/SiteHeader.tsx`：导航新增「文章」→ `/articles`（放在「龙头战法模式」与「关于我们」之间），`pathname.startsWith("/articles")` 时高亮。
- 官网首页不新增文章区块，仅通过顶部导航进入列表。

### 5. 工作台文档路由与开发计划迁移

- 新增 `src/app/workbench/docs/page.tsx`：调用 `listArticles(["workbench", "shared"])`，列表项展示标题、描述、日期与标签，链接到 `/workbench/docs/[slug]`；顶部说明「登录可见的内部文档」。
- 新增 `src/app/workbench/docs/[slug]/page.tsx`：`getArticle(slug, ["workbench", "shared"])`，无结果 `notFound()`；展示标题、日期、标签、返回 `/workbench/docs` 链接与 `MarkdownArticle` 正文。继承工作台布局的动态渲染与登录校验，不额外设置静态生成。
- 迁移 `docs/dev-plan.md` → `content/workbench/dev-plan.md`，在文件头补充 front matter（`title: 开发计划`、`description: 想法与待办记录`、`date: 2026-12-27`、`tags: [开发计划]`），正文保持原内容不变；删除 `docs/dev-plan.md` 及空目录 `docs/`。
- 删除 `src/app/workbench/dev-plan/page.tsx` 中的手写解析器与运行时写盘逻辑；该文件改为服务端 `redirect("/workbench/docs/dev-plan")`，兼容已有链接。
- 修改 `src/components/workbench/WorkbenchShell.tsx` 的 `NAV_ITEMS`：将 `{ href: "/workbench/dev-plan", label: "开发计划", ... }` 替换为 `{ href: "/workbench/docs", label: "文档", description: "开发计划与说明" }`；其余导航项不变。
- `.trae/documents/` 下的方案文档属于内部规划产物，不迁入 `content/`，保持现状。

### 6. 依赖与部署配置

- `package.json` 新增依赖：`gray-matter`、`react-markdown`、`remark-gfm`。
- `next.config.ts` 增加 `outputFileTracingIncludes`，将 `./content/**/*` 纳入工作台文档路由的 Vercel 服务端函数产物：

  ```ts
  const nextConfig: NextConfig = {
    outputFileTracingIncludes: {
      "/workbench/docs": ["./content/**/*"],
      "/workbench/docs/[slug]": ["./content/**/*"],
    },
  };
  ```

  官网文章页为构建期静态生成，构建时直接读取文件，无需额外配置。

## Assumptions & Decisions

- 内容源固定为仓库 Markdown 文件，不建 Supabase 表、不做在线编辑后台；新增/修改文章通过 Git 提交完成。
- 可见范围由所在目录决定（`public` / `workbench` / `shared`），不依赖 front matter 字段声明。
- 首期不支持 MDX 与自定义 React 组件嵌入；如未来需要，可在 `MarkdownArticle` 基础上扩展。
- 列表统一按 `date` 倒序、`order` 升序、`title` 稳定排序，不提供手动置顶字段（可用更大的 `date` 或 `order` 调整）。
- 开发计划仅作为工作台文档区的一篇文章存在，保留 `/workbench/dev-plan` 跳转链接。

## Verification

1. 安装依赖后执行 `npx tsc --noEmit`、`npm run lint`、`npm run build`，确认构建通过且 `/articles`、`/articles/[slug]` 正常生成。
2. `npm run dev` 手动验证：
   - 官网 `/articles` 只列出 `public` 与 `shared` 文章；`public` 文章详情正常渲染标题、日期、标签及正文。
   - 直接访问 `/articles/dev-plan`（工作台专属文章）返回 404。
   - 未登录访问 `/workbench/docs`、`/workbench/docs/dev-plan` 被 `middleware` 重定向到登录页；登录后正常展示列表与原来的开发计划内容。
   - 访问 `/workbench/dev-plan` 正确跳转到 `/workbench/docs/dev-plan`。
   - 用一篇临时测试文章验证表格、任务列表、代码块、引用、图片与链接渲染样式，以及 `draft: true` 在开发环境可见、生产构建产物中不可见；验证完成后删除测试文章。
