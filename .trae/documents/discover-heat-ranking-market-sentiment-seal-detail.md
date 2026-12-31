# 板块发现热度排名 + 全市场情绪条 + 板块跟踪封板细节

## Summary

按产品定位补三类信息：

1. **板块发现 · 热度排名与环比**：板块按热度排序，左栏显示排名、今日涨停数较前一交易日的增减、最高板的升降。
2. **板块发现 · 全市场情绪条**：页面顶部显示全市场涨停、跌停、炸板、连板家数。跌停池与炸板池目前没有抓取，需要新增抓取并存入新表。
3. **板块跟踪 · 封板细节**：涨停单元格增加一行，显示封板时间、封单额、封单回落幅度、炸板次数（数据已入库，目前只用于推断形态）。

「今日」统一指当前所选月份的最后一个交易日，与现有左栏「今日涨停」口径一致。

## Current State Analysis

- **板块发现排序**：[EchelonGrid.tsx](src/components/EchelonGrid.tsx) 第 806-811 行，发现模式按「成组日期倒序 → 名称」排列，与热度无关。
- **热度排名已算未用**：[board-snapshot.ts](src/lib/board-snapshot.ts) 第 225-253 行用 `sortBoardMetaEntries` 算出 `BoardMetaSummary.rank`（0 开始），页面没有展示。
- **发现页左栏副行**：[EchelonGrid.tsx](src/components/EchelonGrid.tsx) 第 1887-1899 行显示「启动 · 成组 · 今日涨停 N」；悬浮提示在第 1785-1789 行。
- **日度统计**：[board-snapshot.ts](src/lib/board-snapshot.ts) 第 226-243 行只保留了窗口最后一天（`windowEnd`）的涨停数与最高板，没有前一交易日的值，无法计算环比。
- **盘后任务**：[market-data.ts](src/lib/fuyao/market-data.ts) 的 `fetchDayPools`（第 181-202 行）只抓涨停池；跌停池、炸板池的接口地址见 [api-test/page.tsx](src/app/workbench/api-test/page.tsx) 第 40-51 行，同样支持 `date_ms` 分页。完整的涨停池只缓存在本地文件，不入库。
- **封板字段**：`stock_daily_prices` 已有 `limit_up_time`、`seal_money`、`max_seal_money`、`open_times`，[PRICE_COLUMNS](src/lib/boards/queries.ts) 第 199-200 行已全部读出；[board-snapshot.ts](src/lib/board-snapshot.ts) 第 189-195 行已把它们写入涨停池条目。
- **单元格**：[echelon.ts](src/lib/echelon.ts) 第 82-90 行构造 `CellDisplay` 时没有带上这些字段；[EchelonGrid.tsx](src/components/EchelonGrid.tsx) 第 220-250 行 `CellContent` 只渲染名称和副行两行，最小高度 48px。
- **金额格式化**：[stock-chart.ts](src/lib/stock-chart.ts) 第 33 行已导出 `formatVolume`。

## Proposed Changes

### 1. 新表 `market_daily_stats`（[supabase/boards.sql](supabase/boards.sql) 末尾追加）

```sql
create table if not exists public.market_daily_stats (
  trade_date text primary key,
  date_ms bigint,
  limit_up_count integer not null default 0,
  limit_down_count integer not null default 0,
  limit_break_count integer not null default 0,
  continued_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.market_daily_stats enable row level security;
drop policy if exists "market_daily_stats_select_authenticated" on public.market_daily_stats;
create policy "market_daily_stats_select_authenticated" on public.market_daily_stats
  for select to authenticated using (true);
grant select on public.market_daily_stats to authenticated;
grant all on public.market_daily_stats to service_role;
```

口径：涨停家数 = 涨停池条数；连板家数 = 涨停池中 `continue_day_cnt >= 2` 的条数；跌停家数 = 跌停池条数；炸板家数 = 炸板池条数。

### 2. 类型（[types.ts](src/lib/types.ts)）

新增：

```ts
export type MarketDailyStat = {
  tradeDate: string;
  limitUpCount: number;
  limitDownCount: number;
  limitBreakCount: number;
  continuedCount: number;
};
```

`BoardMetaSummary` 增加两个可选字段 `prevCount?: number`、`prevMaxBoard?: number`。

`CellDisplay` 增加四个可选字段 `limitUpTime`、`sealMoney`、`maxSealMoney`、`openTimes`。

### 3. 抓取与写入（[market-data.ts](src/lib/fuyao/market-data.ts)、[board-store.ts](src/lib/fuyao/board-store.ts)）

- `board-store.ts` 新增 `writeMarketDailyStats(rows: MarketDailyStat[])`：放在 `writeStockDailyPrices` 之后，写法相同（`createAdminClient()`、为空返回、分批 upsert、`onConflict: "trade_date"`、失败只打 warn）。
- `market-data.ts` 新增 `syncMarketDailyStats()`：
  - 调用现有的 `fetchRecentTradingDays(maxPresetTradingDayCount())` 取交易日历。
  - 查 `market_daily_stats` 中已有日期，找出缺失的交易日。
  - 最多处理最近 20 个缺失的交易日（首次运行后分几次补齐，避免单次任务请求过多）。
  - 每个交易日用 `fetchPaged` 抓三个池，涨停池为空则跳过该日（非交易数据日）。
  - 调 `writeMarketDailyStats` 写入；整体 try/catch，失败只打 warn。
- `refreshLiveSnapshot` 在 `buildIncrementalSnapshot()` 之后调用 `syncMarketDailyStats()`。

### 4. 读取（[queries.ts](src/lib/boards/queries.ts)）

- 新增 `fetchMarketDailyStats(supabase, fromDate)`：用 `safeQuery` 读取 `trade_date >= fromDate` 的行并转成 `MarketDailyStat`；查询失败返回空数组（表未建时不影响页面）。
- `GlobalBoardData` 增加 `marketStatsByDay: Record<string, MarketDailyStat>`；`EMPTY_GLOBAL` 补空对象。
- `loadGlobalBoardData` 与其他查询并行读取 `[latestTradeDate − 120 天, latestTradeDate]` 的数据。
- `loadDiscoverMonthData` 读取 `[月初, 月末]` 的数据，写入 `DiscoverMonthData.marketStatsByDay`（[discover-month.ts](src/lib/boards/discover-month.ts) 增加该字段，空返回值补 `{}`）。
- `sliceDiscoverMonthData` 增加可选参数 `marketStatsByDay`，只保留所选月份的日期。

### 5. 热度排名与环比

- [board-snapshot.ts](src/lib/board-snapshot.ts) 第 226-243 行：取 `windowDates` 倒数第二个交易日为 `windowPrev`，写入 `prevCount` 与 `prevMaxBoard`（窗口只有一天时为 0）。
- [EchelonGrid.tsx](src/components/EchelonGrid.tsx) `sortedGroups` 发现分支（第 806-811 行）：两个板块都有 `rank` 且不相等时按 `rank` 升序；其余情况沿用现有比较。
- 左栏副行（第 1887-1899 行）改为：`#3 · 涨停 12 (+3) · 最高 5板 (↑1) · 启动 12-27`。
  - 排名为 `rank + 1`；前三名用强调色，其余用普通色。
  - 涨停环比：增加显示红色 `(+3)`，减少显示绿色 `(-2)`，不变显示灰色 `(0)`。
  - 最高板：上升 `↑`、下降 `↓`、持平 `=`，颜色规则同上。
  - 超出宽度时截断，完整内容放在悬浮提示里。
- 悬浮提示（第 1785-1789 行）追加「较前一交易日：涨停 +3 · 最高板 ↑1」。

### 6. 全市场情绪条

- 新建 [MarketSentimentBar.tsx](src/components/workbench/MarketSentimentBar.tsx)，属性 `{ date: string; stat?: MarketDailyStat }`。
  - 有数据：`全市场 12-30   涨停 62   跌停 9   炸板 18   连板 21`，涨停与连板用红色，跌停用绿色，炸板用灰色，一行小字。
  - 无数据：`全市场情绪：12-30 暂无数据，盘后任务抓取后显示`。
- [WorkbenchTabs.tsx](src/components/workbench/WorkbenchTabs.tsx) 第 204-213 行增加 `marketStatsByDay={boards.marketStatsByDay}`。
- [BoardDiscoveryWorkbench.tsx](src/components/BoardDiscoveryWorkbench.tsx)：
  - 新增属性 `marketStatsByDay`；`initialMonthData` 调用 `sliceDiscoverMonthData` 时传入。
  - 在工具栏上方渲染 `<MarketSentimentBar date={latestDate} stat={monthData.marketStatsByDay[latestDate]} />`。

### 7. 封板细节

- [echelon.ts](src/lib/echelon.ts) 第 82-90 行：涨停条目把 `limit_up_time`、`seal_money`、`max_seal_money`、`open_times` 写入 `CellDisplay`。
- [EchelonGrid.tsx](src/components/EchelonGrid.tsx) `CellContent` 增加 `showSealDetail` 属性，由 `DataRow` 传入，值为「非发现模式」。
  - 仅当 `cell.isLimitUp` 且至少有一个封板字段时渲染第三行，10px 字号，例如 `09:42 · 2.3亿 · 回落35% · 炸2`。
  - 封单额用 `formatVolume`；回落幅度 = `(maxSealMoney − sealMoney) / maxSealMoney`，无回落显示「未回落」；炸板次数大于 0 显示「炸 N」，否则显示「未炸」。
  - 第三行的悬浮提示显示完整文案：`封板 09:42 · 封单 2.3亿 · 较最高封单回落 35% · 炸板 2 次`。

## Assumptions & Decisions

- 新表的 SQL 需要在 Supabase SQL Editor 执行一次才能生效；执行前盘后任务的写入只会打 warn，页面显示「暂无数据」。
- 历史数据靠盘后任务逐次回补，每次最多 20 个交易日；不提供手动回补入口。
- 情绪条只显示单个交易日的四个数字，不做走势图。
- 封板细节只在板块跟踪页显示；板块发现页的单元格保持两行，避免网格过密。
- 现有「热门 / 冷却」标签的计算方式不改。

## Verification

1. `npx tsc --noEmit`、`npm run lint` 通过。
2. 在 Supabase 执行新表 SQL 后，本地带 `CRON_SECRET` 调用一次 `/api/cron/daily`，确认 `market_daily_stats` 写入最近若干交易日的数据（会请求同花顺接口并写库）。
3. 板块发现页：板块按热度从高到低排列；左栏显示排名、涨停环比、最高板升降；切换月份后情绪条与排名随该月最后一个交易日变化；未抓到数据的月份显示「暂无数据」。
4. 板块跟踪页：涨停单元格出现第三行，封板时间、封单额、回落幅度、炸板次数与数据库字段一致；非涨停单元格与发现页单元格不变。
5. 回归：搜索板块、周期演变图、调整左栏宽度、键盘导航正常。
