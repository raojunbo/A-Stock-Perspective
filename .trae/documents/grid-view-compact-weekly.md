# 梯队网格「全景视图」计划（板块跟踪 + 板块发现）

## 摘要
为两个页面共用的 `EchelonGrid` 增加三档视图模式切换：**标准**（现状）、**紧凑**（缩窄列宽、压缩行高、单元格只留核心信息）、**全景**（按周聚合日期列，一个板块长周期可一屏看完）。在板块跟踪页选择「全景」时自动解除「显示最近」区间限制并展示全部已加载交易日；两页共用同一套模式切换与本地持久化。

## 现状分析
- 两页共用 `src/components/EchelonGrid.tsx`：`COL_WIDTH = 126`（L38），日期表头、`DataRow`、周期阶段格三处都按 `days.map` 逐日渲染（L1805、L368、L2285），`dataWidth = days.length * COL_WIDTH`（L1460）。66 个交易日即 8316px，横滑一次只看约 9 列，且每次加载自动滚到最右（L1700-1739）。
- 板块头/阶段行固定 `h-16`（L1896、L1906、L2313、L2336），股票行 `min-h-[60px]`（跟踪）/`min-h-[48px]`（发现）（L302、L387、L2167），左侧标签行与右侧数据行高度必须一致。
- 板块跟踪页 `TrackedBoardsWorkbench.tsx`：默认 `rangeId = "1m"`（22 个交易日）；`rangeStartDate` 会把成组日早于窗口起始的板块整体过滤（L359-377），`visibleDays = filterTradingDays(snapshot.days, rangeId)`（L397-400），`buildSnapshotFromBoardData` 未传 `windowSize`（默认 66 交易日，`board-snapshot.ts:85,119`）。所以长周期板块默认既被过滤掉、又只能看最近 66 天。
- 板块发现页 `BoardDiscoveryWorkbench.tsx`：`visibleDays` 为所选月份的交易日（约 22 列），同样受列宽限制无法一屏看完。
- 可复用的现成能力：`CellDisplay` 已含 `subline`（涨停为「连板 · 类型」，非涨停为涨跌幅，`limit-up-style.ts:92-112`）、`changePct`、`isLimitUp`；`cellColorClass` 决定背景色；`openStageMenu` 按 `(boardKey, date)` 填写周期阶段；`date-range.ts` 提供了 localStorage + CustomEvent 同步的写法范本。

## 方案设计

### 1. 新增 `src/lib/grid-view.ts`（纯函数 + 偏好存取）
- `export type GridViewMode = "standard" | "compact" | "weekly";`
- `GRID_VIEW_MODE_OPTIONS`: `标准` / `紧凑` / `全景（按周）` 的 id、label、title 文案。
- 偏好存取（仿 `date-range.ts`）：`GRID_VIEW_STORAGE_KEY = "astp-echelon-view-mode-v1"`，`DEFAULT_GRID_VIEW_MODE = "standard"`，导出 `loadGridViewMode()`、`setGridViewMode(mode)`（写 localStorage 并派发 CustomEvent）、`subscribeGridViewMode(listener)`。
- `export type DayColumn = { key: string; dates: string[]; dateLabel: string; subLabel: string };`
- `export function buildDayColumns(days: TradingDay[], mode: GridViewMode): DayColumn[]`
  - `standard`：每天一列，`dateLabel = "YYYY-MM-DD"`，`subLabel = 星期`（沿用现有 `formatDateHeader` 结果，把该函数从 EchelonGrid 移入或复用）。
  - `compact`：每天一列，`dateLabel = "MM-DD"`，`subLabel = 星期`。
  - `weekly`：按自然周（周一为一周起点，用 UTC 解析日期避免时区偏移）把连续交易日分组，每组一列；`key = 组内首日`；`dateLabel = "MM-DD~MM-DD"`（仅一天时只写 `MM-DD`）；`subLabel = "N个交易日"`。
- `export type WeekCellSummary = { strongest: CellDisplay; limitUpCount: number; weekCells: { date: string; cell: CellDisplay }[] };`
- `export function summarizeWeekCells(dates: string[], cells: Record<string, CellDisplay | null>): WeekCellSummary | null`
  - 按日期顺序收集非空单元格；
  - `strongest`：优先取当周**最后一个**涨停单元格（连板高度通常递增），无涨停则取 `changePct` 最大的单元格；
  - `limitUpCount`：当周涨停天数；
  - 空则返回 `null`。
- `export function compactCellText(cell: CellDisplay): string`
  - 涨停：取 `subline` 第一段（`split(" · ")[0]`，如「3连板 / 首板」）；
  - 跌停：`"跌停"`；
  - 其他：`${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}%`。
- `export function weeklyCellTooltip(weekCells: {date, cell}[]): string`：逐行 `MM-DD subline` 拼接（`\n`），作为单元格 title。

### 2. `src/components/EchelonGrid.tsx`：三档视图渲染
新增必选 props：`viewMode: GridViewMode`、`onViewModeChange: (mode: GridViewMode) => void`（由两个工作台传入，避免组件内部状态与跟踪页区间逻辑脱节）。

**尺寸令牌**（在 EchelonGrid 内定义为字面量 Tailwind class 常量对象 `GRID_DENSITY: Record<GridViewMode, {...}>`，保证样式可被扫描）：
| 令牌 | standard | compact | weekly |
|---|---|---|---|
| `colWidth` | 126 | 68 | 92 |
| `boardHeaderHeight`（左板块头 & 右阶段格共用） | `h-16` | `h-12` | `h-12` |
| `stockRowMinHeight`（左标签行 & 右单元格共用） | 跟踪 `min-h-[60px]` / 发现 `min-h-[48px]` | `min-h-[34px]` | `min-h-[40px]` |
| `showBoardMetaLines`（板块头名字下方两行来源/统计小字） | true | false | false |
| `showCellDetailThirdLine`（封板时间/封单第三行） | 现状（跟踪显示） | false | false |

**统一渲染管线**：
- `const columns = useMemo(() => buildDayColumns(days, viewMode), [days, viewMode]);`
- `const density = GRID_DENSITY[viewMode];`
- `const dataWidth = columns.length * density.colWidth;`
- 三处渲染（表头、`DataRow`、阶段行）由 `days.map` 改为 `columns.map`，宽度改用 `density.colWidth`。表头：`weekly` 单行显示 `dateLabel` + 次行 `subLabel`；`standard/compact` 保持两行（日期 + 星期）。
- 表头数据格与 `DataRow` 传入 `columns`、`viewMode`、`density`。

**左侧板块头**：
- 外层与内部按钮高度由 `h-16` 改为 `density.boardHeaderHeight`（按钮改 `h-full`）。
- `compact/weekly` 时隐藏名字下方的两行 `text-[10px]` 来源/统计小字（信息仍保留在 `title` 的 tooltip）。

**左侧股票标签行**：
- 高度类改用 `density.stockRowMinHeight`；`compact/weekly` 仍保留两行文字（名字+标记 / 梯队·代码），因为 34px/40px 可容纳，不做额外精简。

**右侧单元格**：
- `CellContent` 新增 `variant: "standard" | "compact" | "weekly"`（或由 `viewMode` 推导）：
  - `standard`：现状三行内容（名字 / subline / 封单明细）。
  - `compact`：单行居中，文案 `compactCellText(cell)`，`text-[13px] font-semibold`，背景仍用 `cellColorClass(cell)`；`title` 保留 `cell.name` + 完整 `subline` + 封单明细（沿用 `buildSealDetail` 拼接）。
  - `weekly`：该列日期范围调用 `summarizeWeekCells`：无数据渲染等高空格；有数据时第一行取 `strongest` 的 `compactCellText`，若 `limitUpCount >= 2` 第二行显示 `涨停×N`（`text-[10px]`），背景色用 `strongest` 的 `cellColorClass`；`title = weeklyCellTooltip(weekCells)`。
- 空单元格占位与 `CellContent` 使用同一行高类。

**右侧周期阶段行**：
- `standard` / `compact`：与现状一致，按天渲染，可编辑；高度类改 `density.boardHeaderHeight`，内部按钮改 `h-full`。
- `weekly`：每列收集该周内已填阶段（`stageForGroup(group.key, date)`，按日期顺序去重保序，仅记录连续变化也可，实现为保序去重），用 `→` 连接显示（`text-[10px] leading-tight`，超宽 `truncate`，`title` 列出每日阶段）；背景色用最后一个阶段的 `STAGE_CELL_CLASS`。可编辑时点击调用 `openStageMenu(group.key, 该列最后一个交易日, event.currentTarget, boardName)`，`title` 写明「点击填写 {最后交易日} 的板块周期」。发现页 `personalOn=false` 时维持只读空白。
- 空板块占位行高度类同步改 `density.boardHeaderHeight`。

**新增视图控制条**（放在 EchelonGrid 根节点内、表头行上方，两页自动共享）：
- 左侧：「视图」+ 三个分段按钮（标准 / 紧凑 / 全景），点击调用 `onViewModeChange(mode)`；激活态用 `bg-accent/10 text-accent`，非激活 `text-inkMuted hover:bg-surface`。
- 中间提示小字（`hidden md:inline`）：`全景按周聚合，适合回看长周期`。
- 右侧：「最早」「最新」按钮，分别把 `mainScrollRef.current.scrollLeft` 设为 `0` / `scrollWidth`（`onMainScroll` 会同步表头滚动）。

**滚动行为**：现有 `[dataWidth]` effect（L1700）改为依赖 `[dataWidth, viewMode]`：`weekly` 时滚动到最左（最早日期，便于从周期起点看全貌），其余模式维持滚到最右。

### 3. `src/components/TrackedBoardsWorkbench.tsx`：接入视图模式与「全景看全部」
- 新增状态 `viewMode`（初值 `DEFAULT_GRID_VIEW_MODE`），`useEffect` 中 `setViewMode(loadGridViewMode())` 并 `return subscribeGridViewMode(setViewMode)`（与 `TimeRangeControl` 同款写法）。
- `const effectiveRangeId: TimeRangePresetId = viewMode === "weekly" ? "all" : rangeId;`
- `rangeStartDate`（L359-367）改用 `effectiveRangeId`（`"all"` 时 `tradingDayCount` 为 null → 返回 null，不过滤老板块）。
- `snapshot`（L387-395）增加参数 `windowSize: viewMode === "weekly" ? Number.MAX_SAFE_INTEGER : undefined`，依赖加入 `viewMode`，使全景模式用全部已加载交易日构建快照（不新增服务端查询）。
- `visibleDays`（L397-400）改用 `effectiveRangeId`。
- 工具栏「显示最近」`<select>` 在 `viewMode === "weekly"` 时 `disabled` 并加 `title="全景模式展示全部可用日期"`、`opacity-60`（保留 `value={rangeId}`，切回标准/紧凑恢复原区间）。
- 传 `viewMode={viewMode}`、`onViewModeChange={setGridViewMode}`（`lib/grid-view.ts` 的广播写入）给 `EchelonGrid`。

### 4. `src/components/BoardDiscoveryWorkbench.tsx`：接入视图模式
- 同样新增 `viewMode` 状态 + 挂载时读取并订阅。
- 传 `viewMode={viewMode}`、`onViewModeChange={setGridViewMode}` 给 `EchelonGrid`。
- 发现页 `visibleDays` 与按月取数逻辑保持不变；紧凑/全景模式只改变该月日期的列宽与聚合方式。

## 假设与边界
- 不修改服务端取数：`PRICE_WINDOW_DAYS = 120`（约 80 个交易日行情）与 `DISCOVER_MONTH_WARMUP_DAYS = 45` 保持不变；全景模式最多展示已加载的约 80 个交易日，更早的历史行情不在本次范围。
- 不改板块发现页「按成组月份浏览」的取数口径，不做跨月拼接。
- 「全景」按自然周聚合；阶段填写在周列上落笔到该周最后一个交易日，需要精确按天填写时切回标准/紧凑模式。
- 视图模式偏好存 localStorage（不分账号入库），两页通过 CustomEvent 即时同步。
- 不改 `buildSnapshotFromBoardData`、`echelon.ts` 等数据层函数，聚合全部在视图层完成。

## 验证步骤
1. `npx tsc --noEmit` 与 `npx eslint src/lib/grid-view.ts src/components/EchelonGrid.tsx src/components/TrackedBoardsWorkbench.tsx src/components/BoardDiscoveryWorkbench.tsx` 通过。
2. `npm run dev` 打开 `/workbench/tracked`：
   - 切到「紧凑」：列宽变窄、股票行变矮、单元格只显示「连板/涨跌幅」，板块头两行小字隐藏，左右两栏行高仍对齐。
   - 切到「全景」：日期表头按周分列（一屏可见整个周期），「显示最近」选择框禁用；切到「全景」后原先因成组日早于 1 个月而被隐藏的长周期板块重新出现，且从最早一周开始显示。
   - 周列阶段格点击后弹出菜单且落在该周最后交易日；切回「标准」可逐日查看与编辑。
   - 「最早 / 最新」按钮能跳到横向滚动两端；刷新页面后视图模式保持。
3. 打开 `/workbench/discover`：紧凑/全景正常渲染，不出现阶段编辑入口，切月后模式保持。
4. 切换回「标准」模式与改动前视觉一致（列宽 126、行高与单元格三行内容不变）。
