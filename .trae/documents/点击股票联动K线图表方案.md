# 点击股票联动 K 线图表方案

## 一、概要

在周期演变页（`/workbench/echelon`）增加「点选股票 → 查看日 K 图」的盘面联动能力：

- 点击任意股票行（左侧股票行或右侧日期数据行）→ 网格右侧停靠展开个股日 K 图面板，右侧日期网格自适应收窄、不遮挡近期日期列。
- 面板打开后，键盘 `↑` / `↓` 按左栏当前可见顺序**跨板块连续切换**股票（折叠板块跳过），图表与选中高亮同步更新；`Esc` 关闭面板。
- 图表**不自研绘制**：采用开源库 **KLineChart（`klinecharts`，Apache-2.0，零依赖）** 渲染——内置蜡烛图红涨绿跌、成交量副图、MA5/10/20 指标、十字光标与悬停详情、滚轮缩放 / 拖拽平移；我们只负责数据转换、面板外壳与明暗主题样式。
- 数据来自现有 `stock_daily_prices`（库内近 120 天日线，需补读 `volume/turnover` 两列）；不新增数据库表、不新增网络请求。

## 二、现状分析

- **页面数据链路**：`src/app/workbench/echelon/page.tsx:16-54` 调 `loadBoardPageData()` 拿板块库、行情与用户数据 → `EchelonWorkbench` → `EchelonGrid`。
- **行情窗口**：`src/lib/boards/queries.ts:195-197` `PRICE_WINDOW_DAYS = 120`，`stock_daily_prices` 查询 `:514-538` 只选 OHLC 与涨停派生列；`rowToPrice`（`:168-193`）把 `volume` / `turnover` 硬编码为 `0`（`:183-184`），虽库表 `supabase/boards.sql:47-72` 本身有这两列且盘后作业已写入。
- **`stockPricesByDay` 已在 `EchelonWorkbench` 手上**（`EchelonWorkbench.tsx:63`），但未传给 `EchelonGrid`（`:946-971`）。
- **左侧股票行**（`EchelonGrid.tsx:1548-1621`）：
  - 点击回调目前是占位 `window.alert(...)`（`:1552-1558`），可替换为选中逻辑；
  - 右键打开辨识度标记菜单（`:1559-1565`），长按 320ms 浮起后拖动排序（`:937-1058`，抬起时用 `suppressStockClickRef` 抑制 click）；
  - 已有 `data-stock-board` / `data-stock-thscode` 标记（`:1550-1551`）。
- **右侧数据行** `DataRow`（`:246-291`）目前只有 `onContextMenu`，无点击选中；其外层滚动区有鼠标拖动横滑逻辑（`:1224-1267`），拖动后会通过 `onClickCapture` 吞掉 click。
- **选中/键盘导航**：当前全项目无任何 `keydown` 监听（已全局检索无 `onKeyDown/ArrowUp/ArrowDown`），也没有选中态。
- **行标识**：`row.id = boardRowId(boardKey, thscode)` 即 `${boardKey}|${thscode}`（`src/lib/board-label.ts:12-14`）。
- **现有图表范式**：`src/components/PowerChart.tsx` 用 `echarts/core`；本次个股图表不复用 echarts 自绘，改引入专用开源 K 线库（`package.json` 当前无 K 线类依赖）。
- **涨停字段**：`StockDailyPrice`（`src/lib/types.ts:139-161`）已带 `continueDayCnt / limitUpStyle / limitUpTime / sealMoney / maxSealMoney`；`isLimitUpPct` 在 `src/lib/limit-up-style.ts`，`LIMIT_UP_STYLE_DESCRIPTIONS` 可作提示框形态说明。

## 三、方案设计

### 3.1 盘面布局（推荐：右侧停靠侧栏）

- `EchelonGrid` 根容器（`EchelonGrid.tsx:1314-1318`）从纵向 flex 改为横向 flex：`flex w-full min-w-0 items-stretch overflow-hidden rounded-lg border border-line bg-canvas`。
  - 左子容器 `flex min-w-0 flex-1 flex-col`：包住现有 PowerChart 展区、表头行、主体（左标签列 + 右侧日期网格），内部结构不动。
  - 右子容器：仅当存在选中股票时渲染 `<aside>`，固定宽度 `lg:w-[360px] xl:w-[400px]`，`shrink-0 border-l border-line bg-canvas`，纵向铺满整个网格容器高度（含表头行高度，与表格列边界无关），内部 `overflow-y-auto`。
- 响应式兜底：`< lg` 窄屏时同一 `<aside>` 改为固定浮层 `fixed inset-y-0 right-0 z-50 w-[min(360px,92vw)] shadow-xl`，并渲染半透明遮罩（`fixed inset-0 z-40 bg-black/30`，点击关闭）。`lg` 及以上回到停靠布局（`lg:static lg:z-auto lg:shadow-none`）。
- 面板不渲染时表格宽度与当前完全一致，无占位空列。

### 3.2 选中态与点击交互

- `EchelonGrid` 新增状态：`const [selected, setSelected] = useState<{ boardKey: string; thscode: string } | null>(null)`。
- 导航清单 memo（供键盘与「位置 n/m」使用）：
  ```ts
  type NavItem = { boardKey: string; row: GridRow };
  const navItems: NavItem[] = sortedGroups.flatMap((group) =>
    collapsed.has(group.key) ? [] : group.rows.map((row) => ({ boardKey: group.key, row }))
  );
  ```
  顺序即左栏当前可见股票行顺序（已含筛选、特别关注置顶、自定义排序）。
- 左侧股票行（`:1548` 起）：`onClick` 中保留 `suppressStockClickRef` 判断，把 `window.alert` 换成 `setSelected({ boardKey: group.key, thscode: row.thscode })`；选中行追加高亮样式（如 `bg-accent/10 ring-1 ring-inset ring-accent/60`，并在行左侧加 3px 强调竖条），与拖拽浮起态（`z-30 bg-accent/15 ring-2`）区分，拖拽浮起样式优先。
- 右侧 `DataRow`（`:246-291`）：新增 props `selected?: boolean; onSelect?: (row: GridRow) => void`；行容器 `onClick`（仅左键，交给外层滚动区的 `suppressClick` 拦截拖动误触）触发 `onSelect(row)`；选中时行容器加 `outline outline-1 -outline-offset-1 outline-accent/60`（不覆盖单元格自身涨跌背景）。`sortedGroups` 右侧渲染处（`:1712-1719`）传入 `selected = selected?.boardKey === group.key && selected.thscode === row.thscode`。
- 现有交互保持不变：右键仍走 `handleStockContextMenu` 辨识度菜单；长按拖动排序抬起时已置 `suppressStockClickRef`，不会误开面板；面板打开后点击另一只股票只更新选中，不叠加弹窗。

### 3.3 键盘导航（跨板块连续切换）

- `EchelonGrid` 新增 props：`keyboardEnabled?: boolean`（默认 `true`）；`EchelonWorkbench` 传 `keyboardEnabled={!mergeOpen}`，避免合并弹窗打开时 `↑↓` 串改底层选中。
- 在 `EchelonGrid` 内新增 `useEffect` 绑定 `window keydown`，生效条件：`selected !== null && keyboardEnabled`：
  - 忽略带 `metaKey / ctrlKey / altKey` 的组合键；忽略事件源为 `input / textarea / select / contentEditable`。
  - `ArrowDown` / `ArrowUp`：`event.preventDefault()`（阻止页面滚动）；在当前 `navItems` 里找到选中项下标，移动到 `index ± 1`（到首/尾停止，不循环），调用 `setSelected`。
  - `Escape`：若辨识度菜单 `menu` 或阶段菜单 `stageMenu` 打开则先关闭该菜单；否则 `setSelected(null)` 关闭面板。
- 面板未打开（`selected === null`）时不拦截 `↑↓`，不影响页面正常滚动。
- 选中变化后的滚动定位（`useEffect` 依赖 `selected`）：只调整左栏列表容器 `labelScrollRef.current.scrollTop`，将选中行最小滚动到可视区（用命中元素的 `getBoundingClientRect` 与容器的比较计算，避免 `scrollIntoView` 带动整页滚动）；左栏滚动会经 `onLabelScroll`（`:1204-1212`）自动同步右侧日期网格纵向位置。
- 选中项失效时自动关闭：当 `navItems` 变化（切换筛选、折叠所在板块、数据刷新）导致选中 `boardKey + thscode` 不再存在时，`useEffect` 清空 `selected`；合并组/自定义板块变化引起 `EchelonGrid` 按 `key` 重挂载时选中态自然重置。

### 3.4 开源 K 线库接入（KLineChart `klinecharts@10.1.1`）

**依赖**：`package.json` 新增 `"klinecharts": "^10.1.1"`（Apache-2.0，零依赖，约 50KB gzip，自带 TypeScript 类型与中文语言包）。

**数据读取补齐（`src/lib/boards/queries.ts`）**

1. `StockDailyPriceRow`（`:96-115`）增加 `volume: number | null; turnover: number | null;`。
2. `stock_daily_prices` 查询 `select`（`:523`）追加 `volume, turnover`。
3. `rowToPrice`（`:183-184`）改为 `volume: num(row.volume), turnover: num(row.turnover)`。
4. 无需改 SQL —— `supabase/boards.sql:59-60` 两列已存在且盘后入库已写。历史行若为 `0`，成交量显示 `—`。

**纯函数数据层（新增 `src/lib/stock-chart.ts`）**

- `export type StockChartItem = KLineData & { date: string; pct: number; isLimitUp: boolean; continueDayCnt: number | null; limitUpTime: string | null; sealMoney: number | null; limitUpStyle: LimitUpBoardStyle | null }`（复用 `klinecharts` 的 `KLineData` 类型；`timestamp` 用 `Date.parse(\`${date}T00:00:00+08:00\`)`，`volume` 取 `price.volume`）。
- `buildStockChartBars(thscode, name, stockPricesByDay): StockChartItem[]`：遍历 `stockPricesByDay` 各日期取 `prices[thscode]`，过滤 `closePrice > 0` 且 OHLC 有效，按日期升序输出；`isLimitUp = (continueDayCnt ?? 0) > 0 || isLimitUpPct(pct, thscode, /ST/i.test(name))`。
- `buildLimitUpAnnotations(bars)`：输出 `{ timestamp, value: high, text: `${continueDayCnt}板` }`（连板数缺失时 `涨停`），供组件创建标注 overlay。
- `buildChartStyles(dark: boolean): DeepPartial<Styles>`：明暗两套 `setStyles` 入参——`candle.bar` 阳线 `#dc2626`（暗色 `#ef4444`）、阴线 `#059669`（暗色 `#10b981`），`grid` 横线、`xAxis/yAxis` 文字与轴线、`crosshair`、`candle.tooltip` 底色对齐 `PowerChart.tsx:52-67` 的明暗规则。
- 样式与数据转换均为纯函数、带单测价值；**K 线绘制、成交量柱、MA 指标、十字光标、缩放平移全部交给 KLineChart 内置能力，不写任何 canvas 绘制代码**。

**图表组件（新增 `src/components/StockChart.tsx`，"use client"）**

- 生命周期：
  1. `useEffect` 挂载时 `const chart = init(containerRef.current, { locale: "zh-CN", timezone: "Asia/Shanghai", styles: buildChartStyles(isDarkMode()) })`（`init` 返回 `Nullable<Chart>`，为空时直接返回）。
  2. `chart.setDataLoader({ getBars: ({ callback }) => callback(barsRef.current, false) })`；`barsRef` 始终指向当前选中股票的全量 bars（库内 120 天窗口内该股全部可用日线，初始柱宽天然展示最近约 60 根）。
  3. `chart.createIndicator("MA")` 挂主图（内置默认 5/10/20 均线）；`chart.createIndicator("VOL")` 建成交量副图，`chart.setPaneOptions` 调整副图高度（约 80px）。
  4. 涨停日标注：对 `buildLimitUpAnnotations(bars)` 逐条 `chart.createOverlay({ name: "simpleAnnotation", points: [{ timestamp, value }], extendData: text, ... })`（实现时以 `getSupportedOverlays()` 校验内置 overlay 名，若版本差异则回退为仅在内置 tooltip/面板头部展示连板信息）。
  5. `bars` 变化（切换股票）时：更新 `barsRef.current` → `chart.removeOverlay()`（清旧标注）→ `chart.resetData()` 重新走 dataLoader 加载 → 重建标注 → `chart.scrollToRealTime(0)` 回到最右侧最新 K 线；不销毁重建实例，切换无闪烁。
  6. `ResizeObserver` 监听容器调用 `chart.resize()`；`MutationObserver` 监听 `html` 的 `class` 变化，明暗切换时 `chart.setStyles(buildChartStyles(dark))` 重设配色（对齐 `PowerChart.tsx:143-155` 模式）。
  7. 卸载时 `dispose(containerRef.current)`。
- 悬停详情：通过 `chart.setFormatter({ formatDate })` 与内置蜡烛 tooltip 的 `legend.template` 回调（`CandleTooltipLegendsCustomCallback`，读取 `KLineData` 上的扩展字段）追加展示 涨跌幅、成交量/成交额、涨停日「N板 · 涨停时间 · 封单额 · 形态说明（`LIMIT_UP_STYLE_DESCRIPTIONS[limitUpStyle]`）」，无需自绘提示框。
- Props：`{ name; thscode; boardName; boardTag: "临时合并" | "自定义" | null; recognition?: Recognition; bars: StockChartItem[]; index: number; total: number; onClose: () => void }`。
- 面板头部（普通 React DOM，非图表内）：股票名 + 辨识度标签（复用 `RECOGNITION_TAG_CLASS`）+ 代码（`thscode`）｜所属板块名 + 类型标签｜最新交易日 收盘价 / 涨跌幅（红涨绿跌）与连板标签（如有）｜右上角 `✕` 关闭按钮（`aria-label="关闭图表"`）+ 位置 `index+1 / total`。
- 图表容器 `h-[340px] w-full`；`bars.length === 0` 时显示空态「该股在行情窗口内暂无日线数据」，不初始化 KLineChart。
- 底部一行提示：「↑↓ 切换股票 · ESC 关闭 · 滚轮缩放 / 拖动平移」。
- 说明：KLineChart 的缩放手势在图表容器内生效，与表格横向拖拽完全分区，互不干扰。

### 3.5 `EchelonGrid` 与 `EchelonWorkbench` 接线

- `EchelonGrid` Props 新增：
  - `stockPricesByDay?: Record<string, Record<string, StockDailyPrice>>`
  - `keyboardEnabled?: boolean`
- 在 `EchelonGrid` 内用 `useMemo` 由 `selected?.thscode` + `stockPricesByDay` 计算 `bars`（按 `selected` 缓存，切换股票 O(日期数) 毫秒级，无网络请求）；`boardName` 取 `metaForGroup(selected.boardKey)?.name ?? selected.boardKey`；`boardTag` 复用现有 `isCustomBoardKey / isMergeBoardKey` 判断；`recognition` 取 `recognition[boardRowId(selected.boardKey, selected.thscode)]`（与 `row.id` 同值）。
- `EchelonWorkbench.tsx:946-971` 的 `<EchelonGrid>` 传入 `stockPricesByDay={stockPricesByDay}` 与 `keyboardEnabled={!mergeOpen}`。

## 四、假设与决策

1. **布局选型**：右侧停靠侧栏（用户询问推荐后由方案给出）。理由：不遮挡右侧最近日期列，K 线有足够纵向空间，选中行与图表并排便于连续扫股；`< lg` 退化为右侧浮层抽屉。
2. **键盘范围**：跨板块连续切换，仅遍历当前可见且已展开的股票行；到首尾停止不循环；面板未打开时不监听方向键。
3. **图表方案**：使用开源 **KLineChart（`klinecharts`）** 组件，不自研图表绘制；蜡烛图/成交量/MA/十字光标/缩放平移均由库内置提供，本地仅做数据转换、主题样式与面板外壳。不做分时图/实时轮询（现有数据只有日线，分时接口不在本需求范围内）。
4. **交互冲突**：左栏点击/右键/长按拖动三者互不干扰；右侧日期行点击也可选中；合并弹窗打开时禁用方向键导航。
5. **不改数据库**：不新增表、不写 SQL 迁移，仅补读已有 `volume/turnover` 列。

## 五、改动文件清单

| 文件 | 类型 | 改动 |
| --- | --- | --- |
| `package.json` | 修改 | 新增依赖 `klinecharts`（`^10.1.1`） |
| `src/lib/boards/queries.ts` | 修改 | 补读 `volume, turnover` 并映射进 `StockDailyPrice` |
| `src/lib/stock-chart.ts` | 新增 | 日线数据 → `KLineData` 扩展格式、涨停标注数据、明暗主题样式（纯函数，无绘制逻辑） |
| `src/components/StockChart.tsx` | 新增 | 封装 KLineChart 初始化/数据加载/MA+VOL 指标/标注/主题/销毁，加面板头部与空态 |
| `src/components/EchelonGrid.tsx` | 修改 | 选中态、左右行点击选中、行高亮、`↑↓/ESC` 导航与滚动定位、右侧停靠面板布局与响应式 |
| `src/components/EchelonWorkbench.tsx` | 修改 | 向 `EchelonGrid` 透传 `stockPricesByDay` 与 `keyboardEnabled={!mergeOpen}` |

## 六、验证

1. 依赖与规范：`npm install` 后 `npx tsc --noEmit`、`npm run lint` 均通过，构建 `npm run build` 成功。
2. 浏览器手动验证（`/workbench/echelon`）：
   - 点击左侧某股票行 → 右侧面板展开且该行高亮（左侧列表与右侧数据行同步）；右侧数据行点击也能打开；
   - 按 `↑↓` 可在同板块与跨板块间连续切换，折叠的板块被跳过，选中行始终保持在左栏可视区，图表随选定股票即时刷新（名称、代码、涨跌幅、K 线、成交量、均线、涨停标注），切换无白屏闪烁；
   - 鼠标悬停 K 线显示十字光标与开/高/低/收/涨跌幅/涨停信息；滚轮缩放、拖拽平移正常；
   - 右键仍弹出辨识度菜单，长按拖动排序后不误触发选中；`Esc` 先关菜单、再关面板；
   - 切换「全部/辨识度」筛选或折叠选中板块后，面板自动关闭；
   - 打开「合并板块」弹窗时 `↑↓` 不切换股票；
   - 切换明暗主题后图表配色跟随；窄屏（<1024px）下为右侧浮层 + 遮罩点击关闭。
3. 数据兼容：该股可用日线不足时展示实际天数；`volume = 0` 的历史记录不报错、提示框显示 `—`；离开页面无图表实例泄漏（`dispose`）。
