# 每日复盘：Markdown 笔记 + 固定模板 + 公众号一键复制

## 概要

把 `/workbench/notes` 的占位页替换为可用的「每日复盘」笔记页：

- 使用开源 React 编辑器 **md-editor-rt**（MIT）编辑 Markdown，左右分屏实时预览，跟随工作台深浅主题。
- 每天一篇笔记，按 **Asia/Shanghai 自然日** 归档；当天没有笔记时自动填入固定模板（市场概览 / 情绪周期 / 板块梳理 / 操作复盘 / 明日策略 / 心得）。
- 笔记按用户保存到 Supabase（新表 `user_daily_notes`），未登录（本地开发绕过）时降级到浏览器 localStorage，与板块跟踪等现有功能一致。
- 「复制公众号格式」一键把 Markdown 转成带内联样式的 HTML 写入剪贴板，粘贴到公众号编辑器即可保留排版。
- 截图图床使用 **Cloudflare R2**：浏览器 → Next.js 服务端路由（鉴权、校验、代理上传）→ R2，密钥只存在于服务端环境变量。

不在本期范围：导出短视频口播文案、模板在线编辑、直接对接公众号发布 API。

## 变更说明（2026-12-30，用户确认后调整）

用户要求「先不用图床，只做本地图片上传」。以下调整覆盖下文与 R2 相关的内容，其余照旧执行：

- **取消全部 Cloudflare R2 工作**：不安装 `@aws-sdk/client-s3`，不新建 `src/lib/r2.ts` 与上传路由，不新增 `R2_*` 环境变量；「需要你配合的事项」第 1 条作废。
- **图片改为 base64 内嵌**：用户粘贴或选择本地图片后，由前端读取为 `data:image/...;base64,...` 直接写入 Markdown（`onUploadImg` 中 `callback([dataUri])`），不经过任何服务器。读取前用 canvas 等比缩放到最大宽度 1600px 并以 JPEG（quality 0.85）重新编码以控制体积；原文件超过 5MB 时提示「图片过大」并忽略。
- **服务端查询拆分**：正文可能包含 base64，页面只按 `note_date, updated_at` 拉取最近 365 天列表，当前日期的 `content` 单独查一行。
- **localStorage 保存需捕获配额错误**：写入失败时状态显示「保存失败：浏览器存储空间不足」。
- `wechat.ts` 的 `image` 规则原样输出 `src`（`data:` 或 `https:` 均可），并加 `max-width:100%`。

## 变更说明（2026-12-30，第二次：按用户区分云端 / 本地）

用户要求「一般用户只能本地，指定账号保存到云端，并设计一个用户是否有云端编辑能力的东西，未来给 VIP 开通」。以下调整覆盖下文「笔记存储」相关内容：

- **用户能力表 `user_capabilities`**（`supabase/boards.sql`）：主键 `(user_id, capability)`，一行即拥有一项能力，目前只有 `cloud_notes`；`note` 字段仅作可选备注，不区分角色。用户只能读自己的能力行（RLS select own），开通与收回由管理员在 SQL 编辑器或 service_role 完成。未来 VIP 开通 = 为用户插入一行，无需改表、无需改代码。当前已为 `1192653008@qq.com` 开通 `cloud_notes`。
- **保存位置由服务端判定**：`page.tsx` 查 `user_capabilities` 有无 `cloud_notes` 行，向客户端传 `storage: "cloud" | "local"`；客户端不再自行判断，普通登录用户即使绕过界面，也会被 `user_daily_notes` 的 insert / update 策略（要求存在能力行）挡住。
- **本地笔记按用户隔离**：localStorage 键改为 `astp-daily-notes-v1:<userId>`（开发绕过登录时为 `:dev`），同一浏览器上多个账号互不可见；旧的未分用户键 `astp-daily-notes-v1` 在首次读取时迁到当前用户名下。
- 「需要你配合的事项」第 2 条补充：执行 SQL 后，用 `boards.sql` 末尾注释里的 `insert … select id, 'cloud_notes' from auth.users where email = …` 为目标账号开通云端笔记。

## 现状分析

- `src/app/workbench/notes/page.tsx`（32 行）是静态占位页，只有三张「功能开发中」卡片；侧边栏 `WorkbenchShell.tsx:9-14` 已有 `/workbench/notes` 入口，无需改动。
- 工作台鉴权：`src/middleware.ts` 只拦截 `/workbench/:path*`，`/api/workbench/*` 不受中间件保护，每个路由需自行校验登录（参考 `src/app/api/workbench/tracked/backfill/route.ts:35-56`：开发绕过判断 → `createClient()` → `getUser()` → 401）。`src/app/workbench/layout.tsx` 只把 `userEmail` 传给壳组件，不提供 `user.id`，子页面需自行 `createClient()` + `auth.getUser()`（参考 `src/app/workbench/profile/page.tsx:13-29`）。
- 持久化惯例：登录用户数据存 Supabase，表结构与 RLS 全部写在单一幂等脚本 `supabase/boards.sql`（无 migration 工具，需在 Supabase 控制台手工执行）；客户端直接用 `createClient()`（`src/lib/supabase/client.ts`）做 `.from().upsert()`（参考 `src/components/EchelonGrid.tsx:977-1006`）；未登录时降级 localStorage，键名前缀 `astp-<feature>-v<n>`（如 `src/lib/tracked-boards.ts:200`）。
- RLS 模板（`supabase/boards.sql:202-216`）：每张表 `select/insert/update_own` 策略，`auth.uid() = user_id`，`grant … to authenticated` + `grant all … to service_role`。
- 服务端密钥惯例：`src/lib/supabase/admin.ts` 使用 `import "server-only"`，密钥通过服务端环境变量注入，禁止 `NEXT_PUBLIC_` 前缀。`.env.example` 列出全部环境变量。
- 日期工具：`shanghaiDateOf(value)`（`src/lib/tracked-boards.ts:50`）把时间戳转成上海时区 `YYYY-MM-DD`，客户端可用。
- 主题：`src/components/theme/ThemeToggle.tsx` 通过 `<html class="dark">` 切换，默认深色。
- 项目已依赖 `react-markdown` + `remark-gfm`（仅用于文档页），没有任何剪贴板 / 文件导出 / Markdown→HTML / S3 工具；没有任何编辑器类依赖。
- 语义色令牌：`bg-canvas / bg-surface / border-line / border-lineStrong / text-ink / text-inkMuted / text-inkDim / text-accent / text-onAccent`。

## 决策记录

| 事项 | 决定 | 依据 |
| --- | --- | --- |
| 编辑器 | `md-editor-rt`（React 原生、MIT、内置深色主题、中文界面、`onUploadImg`/`onSave` 回控） | 用户确认 |
| 公众号发布 | 应用内「一键复制公众号格式」：Markdown → 内联样式 HTML → 剪贴板 `text/html` | 用户确认 |
| 每日模板 | 由我起草默认模板，每日首次打开自动填入，内容可随意修改；模板是代码常量 | 用户确认 |
| 笔记存储 | Supabase 表 `user_daily_notes`，主键 `(user_id, note_date)`；未登录降级 localStorage | 与板块跟踪一致的既有惯例 |
| 图床 | **Cloudflare R2**，经服务端路由代理上传 | 用户指定。R2 免费 10 GB 存储 + 每月 100 万次写 / 1000 万次读，流量永久免费，超出后 $0.015/GB/月；当前用量下费用为 $0 |
| R2 接入方式 | 服务端路由 `POST /api/workbench/notes/upload-image` 用 `@aws-sdk/client-s3` 上传；浏览器不接触 R2 密钥，无需配置跨域 | 比「预签名 URL 直传」少一步 R2 跨域配置 |
| 笔记日期键 | 上海时区自然日，而非交易日 | 周末也可能写周复盘；不依赖数据库行情数据 |

## 实施步骤

### 1. 安装依赖

```bash
npm i md-editor-rt markdown-it @aws-sdk/client-s3
npm i -D @types/markdown-it
```

- `markdown-it` 是 md-editor-rt 的底层解析器，公众号转换也直接用它，保证预览与导出一致；因直接 import，需显式写入 `package.json`。
- `@aws-sdk/client-s3` 仅在服务端路由中使用（R2 提供 S3 兼容接口），不影响浏览器包体积。

### 2. 数据库：追加到 `supabase/boards.sql` 末尾

按文件现有风格（幂等 `create … if not exists`、`drop policy if exists` 后再 `create policy`）追加：

```sql
-- ----------------------------------------------------------------------------
-- 用户复盘笔记层：每个用户每个自然日一篇 Markdown 笔记
-- ----------------------------------------------------------------------------

create table if not exists public.user_daily_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  note_date date not null,              -- Asia/Shanghai 自然日 YYYY-MM-DD
  content text not null default '',     -- Markdown 正文
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, note_date)
);

alter table public.user_daily_notes enable row level security;

drop policy if exists "user_daily_notes_select_own" on public.user_daily_notes;
create policy "user_daily_notes_select_own" on public.user_daily_notes
  for select using (auth.uid() = user_id);
drop policy if exists "user_daily_notes_insert_own" on public.user_daily_notes;
create policy "user_daily_notes_insert_own" on public.user_daily_notes
  for insert with check (auth.uid() = user_id);
drop policy if exists "user_daily_notes_update_own" on public.user_daily_notes;
create policy "user_daily_notes_update_own" on public.user_daily_notes
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "user_daily_notes_delete_own" on public.user_daily_notes;
create policy "user_daily_notes_delete_own" on public.user_daily_notes
  for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_daily_notes to authenticated;
grant all on public.user_daily_notes to service_role;
```

### 3. 环境变量：编辑 `.env.example`

追加以下服务端变量（无 `NEXT_PUBLIC_` 前缀），并附中文注释：

```bash
# Cloudflare R2 图床（复盘截图）
R2_ACCOUNT_ID=            # Cloudflare 账户 ID，见 R2 概览页的 Endpoint
R2_ACCESS_KEY_ID=         # R2 API Token 的 Access Key ID
R2_SECRET_ACCESS_KEY=     # R2 API Token 的 Secret Access Key
R2_BUCKET=note-images     # 存储桶名称
R2_PUBLIC_BASE_URL=       # 桶的公开访问地址，如 https://pub-xxxx.r2.dev（末尾不带斜杠）
```

### 4. R2 客户端：新建 `src/lib/r2.ts`

- 顶部 `import "server-only"`，与 `src/lib/supabase/admin.ts` 同样做法。
- `isR2Configured()`：五个 `R2_*` 变量齐全返回 true。
- `createR2Client()`：`new S3Client({ region: "auto", endpoint: \`https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com\`, credentials: { accessKeyId, secretAccessKey } })`。
- `buildPublicUrl(key)`：`${R2_PUBLIC_BASE_URL}/${key}`。

### 5. 上传路由：新建 `src/app/api/workbench/notes/upload-image/route.ts`

`export async function POST(req: Request)`：

1. 鉴权：`isDevAuthBypassEnabled()` 为真时放行（`ownerId = "dev"`）；否则 `isSupabaseConfigured()` → `createClient()` → `getUser()`，无用户返回 401，`ownerId = user.id`。该路径不在中间件保护范围内，必须自行校验。
2. `isR2Configured()` 为假返回 503 与 `{ error: "图床未配置" }`。
3. 解析 `formData()`，取 `file`；校验必须是 `File`、`type` 属于 `image/png | image/jpeg | image/gif | image/webp`、大小 ≤ 4 MB（`Vercel` 请求体上限 4.5 MB），否则返回 400 并带中文错误信息。
4. 对象键：`${ownerId}/${noteDate }/${Date.now()}.${ext}`，`noteDate` 从表单字段读取并用 `isValidNoteDate` 校验，缺失时用当天。
5. `PutObjectCommand({ Bucket, Key, Body: Buffer.from(await file.arrayBuffer()), ContentType: file.type })`。
6. 成功返回 `{ url: buildPublicUrl(key) }`；捕获异常后 `console.warn("[r2] upload failed", err)` 并返回 502。

### 6. 数据层与工具：新建 `src/lib/notes/`

**`src/lib/notes/daily-notes.ts`**

- `export type DailyNote = { noteDate: string; content: string; updatedAt: string | null }`
- `DAILY_NOTE_STORAGE_KEY = "astp-daily-notes-v1"`，localStorage 值为 `Record<date, DailyNote>`。
- `todayShanghaiDate()`：`shanghaiDateOf(Date.now())`（从 `@/lib/tracked-boards` 复用）。
- `shiftDate(date, days)`、`isValidNoteDate(date)`（正则校验 `YYYY-MM-DD` 且可解析）、`formatNoteTitle(date)`（如 `12月30日 周三`）。
- `loadLocalNotes()` / `saveLocalNote(note)`，内部 `try/catch`，与 `src/lib/tracked-boards.ts` 的本地降级写法一致。
- `saveRemoteNote(userId, note)`：`createClient().from("user_daily_notes").upsert({ user_id: userId, note_date, content, updated_at: new Date().toISOString() }, { onConflict: "user_id,note_date" })`，有 `error` 则 `throw`。
- `loadRemoteNote(userId, date)`：单行 `select("note_date,content,updated_at")`。
- `uploadNoteImage(noteDate, file)`：`FormData` 追加 `file` 与 `noteDate`，`fetch("/api/workbench/notes/upload-image", { method: "POST", body })`，非 2xx 时 `throw new Error(响应中的 error)`，成功返回 `url`。

**`src/lib/notes/template.ts`**

- `export function buildDailyTemplate(date: string): string`，返回以下 Markdown（标题行填入日期与星期）：

```markdown
# {date}（{weekday}）复盘

## 一、市场概览
- 指数：上证 　深成 　创业板　
- 成交额：
- 涨跌家数：涨　跌　涨停　跌停　

## 二、情绪周期
- 当前阶段：启动 / 发酵 / 高潮 / 分歧 / 退潮 / 冰点
- 赚钱效应：
- 亏钱效应：
- 最高连板：

## 三、板块梳理
- 主线：
- 支线 / 轮动：
- 明日关注：

## 四、操作复盘
| 操作 | 标的 | 理由 | 结果 | 反思 |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## 五、明日策略
- 

## 六、心得
- 
```

**`src/lib/notes/wechat.ts`**

- `export function buildWeChatHtml(markdown: string): string`：
  - `new MarkdownIt({ html: false, linkify: true, breaks: false })`，禁用原始 HTML，保证粘贴内容安全。
  - 公众号会剥离 `class` 与 `<style>`，只保留内联样式，因此通过覆写 `renderer.rules` 为每类标签直接输出 `style`：`heading_open`（按 `token.tag` 区分 h1–h3）、`paragraph_open`、`strong_open`、`em_open`、`blockquote_open`、`bullet_list_open`（`list-style-type: disc`）、`ordered_list_open`（`decimal`）、`list_item_open`、`hr`、`link_open`、`image`、`table_open/th_open/td_open`、`code_inline`、`fence`。
  - 样式基线：正文 `font-size:16px; color:#333; line-height:1.75; letter-spacing:0.5px`；标题加粗 `#1f2937`；引用 `border-left:4px solid #d97706; background:#fff7ed`；表格 `border:1px solid #e5e7eb` 折叠边框；图片 `max-width:100%; display:block`。
  - 最终包裹为 `<section style="{基线} padding: 0 8px;">…</section>`。
- 工具栏不开放 `task`（任务列表），因为 markdown-it 原生不支持，避免预览与公众号导出不一致。

**`src/lib/notes/clipboard.ts`**

- `export async function copyRichText(html: string, text: string): Promise<boolean>`：
  - 优先 `navigator.clipboard.write([new ClipboardItem({ "text/html": Blob, "text/plain": Blob })])`。
  - 失败时回退：创建隐藏 `contenteditable` 容器写入 HTML，`document.execCommand("copy")` 后移除。

### 7. 编辑器封装：新建 `src/components/workbench/DailyNoteEditor.tsx`

- `"use client"`，`import { MdEditor } from "md-editor-rt"` 与 `import "md-editor-rt/lib/style.css"`（App Router 允许在组件内引入第三方全局样式）。
- Props：`{ value: string; onChange: (v: string) => void; onSave: () => void; onUploadImg: (files: File[], callback: (urls: string[]) => void) => void }`。
- 通过 `MutationObserver` 监听 `<html>` 的 `class`，把编辑器 `theme` 同步为 `"dark" | "light"`，与 `ThemeToggle` 联动。
- 配置：`language="zh-CN"`、`previewTheme="default"`、`noMermaid`、`noKatex`（减小体积）、`toolbars` 仅保留 `bold, italic, strikeThrough, title, quote, unorderedList, orderedList, table, codeRow, link, image, -, revoke, next, =, pageFullscreen, preview`、`footers={[]}`、`style={{ height: "70vh", borderRadius: 8 }}`。
- 实现前先核对安装版本 `node_modules/md-editor-rt/lib/types/MdEditor/type.d.ts` 中的属性名（如 `noIconfont` 是否存在），按实际类型定义传参。
- 父组件用 `next/dynamic(() => import("./DailyNoteEditor"), { ssr: false })` 加载，避免 CodeMirror 在服务端执行。

### 8. 页面主体：新建 `src/components/workbench/DailyNotesWorkbench.tsx`

`"use client"`，Props：`{ userId: string | null; initialDate: string; initialNote: DailyNote | null; noteDates: string[] }`。

布局（整体 `flex w-full flex-col gap-4`，最大宽度 `max-w-6xl`）：

- 顶部：标题「每日复盘」+ 副标题 `{formatNoteTitle(date)} · 保存状态`；右侧日期导航：`前一天` / `<input type="date" max={今天}>` / `后一天` / `今天`。
- 左侧 `lg:w-44` 历史列表：显示有笔记的日期（最近 30 条），点击切换；当前日期高亮 `text-accent`。
- 右侧操作栏：保存状态文字（`未保存的更改` / `保存中…` / `已保存 HH:mm` / `保存失败，请重试`）+ 按钮「下载 .md」（次要样式）与「复制公众号格式」（主按钮样式，与 `LoginForm.tsx:125` 一致）。
- 编辑器：`DailyNoteEditor`。
- 右下角轻提示 `notice`，`setTimeout` 3 秒后清除（与 `BoardDiscoveryWorkbench.tsx:76-80` 的做法一致）。

行为：

1. **加载**：进入某日期时，优先用服务端传入的 `initialNote`；切换到其他日期，登录态 `loadRemoteNote(userId, date)`，否则读 localStorage。没有笔记则 `content = buildDailyTemplate(date)` 且不自动保存，用户修改后才开始保存。
2. **自动保存**：`onChange` 更新 `content` 并 `dirty=true`；用 `useRef` 定时器做 800ms 防抖后 `persist()`。`onSave`（Ctrl+S）立即 `persist()`。
3. **persist**：`canPersist = Boolean(userId && isSupabaseConfigured())`，为真走 `saveRemoteNote`，否则 `saveLocalNote`；成功更新 `savedAt`，失败置 `error` 并 `console.warn("[daily-notes] …")`。
4. **日期切换**：先 `flush` 未保存内容，再加载目标日期；`noteDates` 本地状态合并新增日期。
5. **图片**：`onUploadImg` 中对每个文件调用 `uploadNoteImage(date, file)`，`Promise.all` 后 `callback(urls)`；失败提示路由返回的中文错误（如「图床未配置」「图片大小不能超过 4MB」）。本地开发绕过模式下同样可用（对象归入 `dev/` 目录）。
6. **复制公众号格式**：`buildWeChatHtml(content)` + `copyRichText(html, content)`，成功提示「已复制，请到公众号编辑器粘贴」。
7. **下载 .md**：`new Blob([content], { type: "text/markdown" })` + `URL.createObjectURL`，文件名 `复盘-{date}.md`。

### 9. 页面：改写 `src/app/workbench/notes/page.tsx`

替换占位卡片，保留 `metadata`：

- `export const dynamic = "force-dynamic"`，读取 `searchParams.date`（非法或缺失则取 `todayShanghaiDate()`）。
- `isDevAuthBypassEnabled()` 为真或未配置 Supabase 时：`userId=null, initialNote=null, noteDates=[]`。
- 否则 `createClient()` + `auth.getUser()`；有用户时查询 `user_daily_notes`：`.select("note_date,content,updated_at").eq("user_id", user.id).order("note_date", { ascending: false }).limit(365)`；拆成 `noteDates` 与 `initialNote`（与 `date` 匹配的行）。
- 渲染 `<DailyNotesWorkbench … />`。

## 需要你配合的事项

1. **Cloudflare R2 开通与配置**（Dashboard → R2）：需绑定信用卡，免费额度内不扣费。
   - 创建存储桶 `note-images`。
   - 桶 → Settings → Public access：开启 `r2.dev` 开发域名（或绑定自定义域名），复制公开访问地址。
   - R2 概览 → Manage R2 API Tokens → 创建「Object Read & Write」令牌，记录 Access Key ID 与 Secret Access Key；Account ID 在 R2 概览页 Endpoint 中。
   - 把五个 `R2_*` 变量填入 `.env.local`（线上部署环境同样需要配置）。
2. **执行 SQL**：在 Supabase 控制台 → SQL Editor 执行 `supabase/boards.sql` 新增部分（整份脚本幂等，整体执行亦可），生成 `user_daily_notes` 表。执行前页面仍可打开，但登录态保存会报错。

## 验证

1. `npx tsc --noEmit` 与 `npm run lint` 通过。
2. Supabase 控制台确认 `user_daily_notes` 表及四条 RLS 策略存在；Cloudflare 控制台确认 `note-images` 桶已开启公开访问。
3. `npm run dev` 后访问 `http://localhost:3000/workbench/notes`：
   - 今日笔记自动填入模板，标题日期正确；编辑后状态从「保存中…」变为「已保存 HH:mm」；刷新页面内容仍在。
   - 用「前一天 / 后一天 / 日期选择」切换到其他日期显示空白模板；回到今天内容恢复；左侧历史列表出现已保存日期。
   - 粘贴一张截图：Markdown 中出现 `https://pub-xxxx.r2.dev/...` 图片链接，预览区显示图片；R2 控制台能看到该对象。未配置 `R2_*` 时提示「图床未配置」而不是静默失败。
   - 点击「复制公众号格式」后，在公众号后台编辑器粘贴，标题 / 列表 / 表格 / 引用样式保留，图片被公众号自动转存（需你实际粘贴确认）。
   - 点击「下载 .md」得到 `复盘-YYYY-MM-DD.md`。
   - 切换工作台深浅主题，编辑器主题同步切换。
4. 登录态与 `DEV_SKIP_AUTH=true` 本地绕过两种模式下，分别验证云端保存与 localStorage 降级；绕过模式下上传的截图落在 R2 的 `dev/` 目录。
