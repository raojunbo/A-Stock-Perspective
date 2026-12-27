# A-Stock Short-Term Perspective

短线情绪复盘：按交易日持续跟踪板块梯队与同板块个股，并记录板块生命周期。行情数据来自[扶摇涨停池](https://fuyao.aicubes.cn/docs/api-reference/limit-up-data/)等同花顺扶摇接口。

## 单域名路径

官网与工作台属于同一个 Next.js 应用，生产环境共用同一域名，仅按路径区分，不使用 `www` / `app` 子域或 rewrites。

| 路径 | 说明 | 登录要求 |
| --- | --- | --- |
| `/` | 官网首页 | 公开 |
| `/features` | 功能介绍 | 公开 |
| `/articles` | 文章列表与详情 | 公开 |
| `/login` | 邮箱密码登录与注册 | 公开 |
| `/workbench` | 默认跳转周期演变 | 需要登录 |
| `/workbench/echelon` | 板块梯队跨日视图 | 需要登录 |
| `/workbench/narratives` | 分词台账 | 需要登录 |
| `/workbench/docs` | 文档列表与详情（开发计划等） | 需要登录 |
| `/workbench/dev-plan` | 跳转 `/workbench/docs/dev-plan` | 需要登录 |
| `/workbench/api-test` | 同花顺接口调试 | 需要登录 |

## 内容管理

文章以仓库内 Markdown 文件为唯一来源，通过 Git 提交后随部署生效：

| 目录 | 展示位置 | 说明 |
| --- | --- | --- |
| `content/public/` | 官网 `/articles` | 公开文章 |
| `content/workbench/` | 工作台 `/workbench/docs` | 仅登录后可见的内部文档 |
| `content/shared/` | 官网与工作台都展示 | 两边共用文章 |

- 文件名即 URL slug，使用小写英文、数字与连字符（如 `dev-plan.md`），全库唯一；文章平铺在分区目录内，不建子目录。
- 文件头使用 YAML front matter，`title`、`date`（`YYYY-MM-DD`）必填，`description`、`updated`、`tags`、`draft`（默认 `false`）、`order`（同日期排序靠前）可选：

  ```markdown
  ---
  title: 开发计划
  description: 想法与待办记录
  date: 2026-12-27
  tags: [开发计划]
  ---
  ```

- `draft: true` 仅在非生产环境可见；列表按 `date` 倒序、`order` 升序、标题顺序排列。
- 页面会用 front matter 的 `title` 渲染文章标题，正文不要再写一级标题（`#`），从 `##` 开始即可。
- 图片等静态资源放 `public/images/`，文章内使用 `/images/...` 绝对路径引用。

## 开发

```bash
npm install
cp .env.example .env.local
npm run dev
```

浏览器打开：

- 官网：[http://localhost:3000/](http://localhost:3000/)
- 工作台：[http://localhost:3000/workbench](http://localhost:3000/workbench)

## Supabase Auth

1. 创建 Supabase 项目，将 Project URL 和 anon key 填入 `.env.local`：

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
   DEV_SKIP_AUTH=false
   ```

2. 在 Supabase 控制台的 Authentication / Providers 中启用 Email 密码登录。
3. 在 URL Configuration 中将 Site URL 设置为同一站点域名，例如 `https://yourdomain.com`；本地开发使用 `http://localhost:3000`。邮箱密码流程不需要 `/auth/callback`，也无需配置第二个子域。
4. 登录页支持注册。若开启 Confirm email，注册后需先完成邮箱确认再登录；关闭时注册可直接建立会话。

仅 `/workbench/*` 由 `src/middleware.ts` 保护。未登录访问会跳转 `/login?next=...`，登录后返回原路径；官网和功能页始终公开。

### 本地跳过鉴权

只调试页面且暂未配置 Supabase 时，可在 `.env.local` 设置：

```bash
DEV_SKIP_AUTH=true
```

该开关只在非生产环境生效，工作台账号显示为「本地开发」。生产环境即使误设为 `true` 也不会绕过鉴权；正式部署必须配置 Supabase 并保持登录保护。

## 数据与配色

- 相对昨收涨：红底；跌：绿底。
- 涨停：深红；跌停：深绿。
- 数据来自**同花顺扶摇接口**（涨停池、交易日历、行情快照），不使用本地模拟数据。
- 板块构建与行情抓取只由盘后作业触发（`/api/cron/daily`，Vercel Cron 每交易日 15:01），且全程增量：只拉最近收盘日涨停池与数据库中缺失的当日行情；涨停日的连板数、涨停形态（一字/T字/地天/秒板/尾盘/烂板）、涨停时间、开板次数与封单额在落库时一并写入 `stock_daily_prices`。页面请求只读 Supabase 三表（板块实例 / 跟踪成员 / 每日行情）并在渲染时算板块统计与周期阶段，不发起任何同花顺请求，也不依赖中间产物文件。
- 每日涨停池与分词台账缓存在 `.data/fuyao`（仅盘后作业使用），板块库、跟踪股票池、每日行情与用户标记存于 Supabase（见 `supabase/boards.sql`）。本地手动触发需在 `.env.local` 配置 `CRON_SECRET`。
- 时间范围以最近已收盘交易日为终点，覆盖最近 2 周、1 个月、2 个月、3 个月与全部可用日期；切换范围只截取对应窗口，不重新计算生命周期。
