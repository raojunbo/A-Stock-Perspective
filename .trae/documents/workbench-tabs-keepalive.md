# 工作台左侧 Tab：单容器客户端保活

## 概要

用户反馈：点左侧「板块发现 / 板块跟踪」tab 切换时，数据与页面状态都重新获取、重新构建。按要求采用**最正统的方式**：不做跨请求数据缓存、不改 Next 路由卸载行为，而是把左侧 4 个 tab（板块发现 / 板块跟踪 / 每日复盘 / 盯盘助手）放进**同一个客户端 Tabs 容器**里，首次进入某 tab 时加载其数据并挂载，之后切换只切显示（常驻挂载），状态、DOM、滚动位置全部保留。

已确认的关键点：
- 只做页面保活，不做数据缓存、不加刷新按钮；
- 地址栏不随 tab 切换变化（保持进入工作台时的路径），刷新页面回到地址栏对应的 tab；
- 每个 tab 首次打开时现查 Supabase（不做跨请求缓存）；已打开过的 tab 再切换不请求。

## 现状确认

点击左侧 tab 是 `<Link href="/workbench/...">` 的 Next App Router 导航。工作台各页面都是 `export const dynamic = "force-dynamic"` 的独立 Server Component，每次切换都会：重新查 Supabase（`queries.ts` / notes 页内查询）→ 旧页面卸载 → `loading.tsx` 骨架 → 新页面挂载并重建派生数据与网格 DOM → 页面内状态（筛选、折叠、搜索词、弹窗、滚动、日期、编辑器状态等）全部重置。

## 方案总览

```
WorkbenchShell（layout，客户端）
 ├─ 左侧导航：点击 → 若在 tabs 容器内则 preventDefault + switchWorkbenchTab(tab)（不发路由导航）
 ├─ 顶部栏：按「当前激活 tab」显示时间范围控件等
 └─ main
     └─ <WorkbenchTabs initialTab boardsData notesData focusBoardId>（客户端容器）
         ├─ panel: discover → BoardDiscoveryWorkbench
         ├─ panel: tracked  → TrackedBoardsWorkbench
         ├─ panel: notes    → DailyNotesWorkbench
         └─ panel: watch    → WatchAssistant
```

- 4 个路由（`/workbench/discover`、`/workbench/tracked`、`/workbench/notes`、`/workbench/watch`）都只渲染同一个 `WorkbenchTabs`，各自只加载自己这个 tab 的初始数据；直接访问 URL / 刷新时表现不变。
- 进入后 tab 切换是纯客户端状态，不触发路由导航；每个 panel 首次激活时才挂载，之后保留在 DOM 中隐藏（`invisible absolute` + `inert`），不重建。
- 非首次激活的 tab 再切回不请求数据；两个"数据组"：
  - **板块组**：discover / tracked / watch 共用一份 `BoardsWorkspaceData`；
  - **复盘组**：notes 用 `NotesWorkspaceData`。
  首次激活某 tab 时现查其所属数据组的最新数据（这样在发现页跟踪板块后首次打开跟踪页能看到新板块；在跟踪页改完跟踪后首次打开盯盘助手也是最新数据）。

## 实施步骤

### 1. 客户端 tab 事件与状态：新建 `src/lib/workbench-tabs.ts`

纯客户端模块，无 JSX：

```ts
export type WorkbenchTabKey = "discover" | "tracked" | "notes" | "watch";
export const WORKBENCH_TABS: { key: WorkbenchTabKey; href: string; label: string }[] = [...];
export function pathnameToWorkbenchTab(pathname: string): WorkbenchTabKey | null; // 匹配 4 个路径
export type SwitchTabDetail = { tab: WorkbenchTabKey; focusBoardId?: string | null };
export function switchWorkbenchTab(detail: SwitchTabDetail): void;   // 派发 window 事件 "astp-workbench-switch-tab"
export function subscribeWorkbenchTabSwitch(handler: (d: SwitchTabDetail) => void): () => void;
// 当前激活 tab（供 WorkbenchShell 高亮与顶部栏判断；容器挂载时写入，卸载时置 null）
export function setActiveWorkbenchTab(tab: WorkbenchTabKey | null): void;
export function getActiveWorkbenchTab(): WorkbenchTabKey | null;
export function subscribeActiveWorkbenchTab(handler: () => void): () => void;
export function useActiveWorkbenchTab(): WorkbenchTabKey | null;      // useSyncExternalStore 实现
```

- `setActiveWorkbenchTab` 内部保持模块级变量 + 订阅者集合；`useActiveWorkbenchTab` 用 `useSyncExternalStore(subscribe, getSnapshot, getSnapshot)`，SSR fallback 返回 `null`（避免 hydration 不一致，客户端挂载后 effect 立即写入真实值）。`useActiveWorkbenchTab` 放在本文件（`"use client"` 文件里 import react 即可，或单独放到 `src/lib/use-workbench-tab.ts` 以避免在非客户端 import；按现有项目习惯，本文件只被 `"use client"` 组件引用，直接写 hook 也可以）。

### 2. 数据加载器

#### 2.1 `src/lib/boards/queries.ts`

- 保持 `loadGlobalBoardData`、`loadTrackedBoardsPageData` 原样（不缓存）。
- 抽取内部函数 `fetchUserTrackedData(supabase, userId)`，返回 `{ trackedBoards, trackedStocks, initialMarks, initialStages, initialStockOrder }`（即现有 `loadTrackedBoardsPageData` 460-599 行逻辑）。
- 新增类型与加载函数（React `cache()` 仅做单次请求内去重）：

```ts
export type BoardsWorkspaceData = GlobalBoardData & {
  trackedBoards: TrackedBoard[];
  trackedStocks: TrackedBoardStock[];
  initialMarks: Record<string, Recognition>;
  initialStages: Record<string, Record<string, ThemeStageLabel>>;
  initialStockOrder: Record<string, string[]>;
  trackedSourceBoardKeys: string[];
  trackedBoardIdBySource: Record<string, string>;
};

export const loadBoardsWorkspaceData = cache(async (): Promise<BoardsWorkspaceData> => { ... });
```

  - `await loadGlobalBoardData()` → `getReadContext()`；无登录会话 / `userId` 为空时跟踪数组为空对象/空数组；否则 `fetchUserTrackedData`。
  - `trackedSourceBoardKeys` = 去重后的 `sourceBoardKey` 列表；`trackedBoardIdBySource` = `sourceBoardKey -> id`（与旧 `loadBoardDiscoveryPageData` 一致）。
- 删除不再使用的 `loadBoardDiscoveryPageData`；`loadTrackedBoardsPageData` 改用 `fetchUserTrackedData` 保持导出（`watch/page.tsx` 改造后如无引用可一并删除导出，按实际引用决定）。

#### 2.2 复盘数据：新建 `src/lib/notes/server.ts`（`import "server-only"`）

把 `src/app/workbench/notes/page.tsx` 的查询逻辑原样搬出来：

```ts
export type NotesWorkspaceData = {
  userId: string | null;
  storage: NotesStorage;
  initialDate: string;
  initialNote: DailyNote | null;
  noteDates: string[];
};

export async function loadNotesWorkspaceData(initialDate: string): Promise<NotesWorkspaceData>;
export function resolveInitialNoteDate(dateParam?: string | string[]): string; // 校验 ?date= 否则 todayShanghaiDate()
```

- 逻辑与现有 `notes/page.tsx` 23-85 行完全一致（能力查询 `cloud_notes`、365 天日期列表、当前日期正文一行）。

### 3. 客户端容器：新建 `src/components/workbench/WorkbenchTabs.tsx`（`"use client"`）

Props：

```ts
type Props = {
  initialTab: WorkbenchTabKey;
  boardsData: BoardsWorkspaceData | null; // 入口 tab 属于板块组时由页面传入
  notesData: NotesWorkspaceData | null;   // 入口 tab 是 notes 时由页面传入
  focusBoardId?: string;                  // 入口为 tracked 时的 ?board=
};
```

状态：

- `activeTab`（初值 `initialTab`）、`visited: Record<WorkbenchTabKey, boolean>`（初值仅 `initialTab: true`）；
- `boards`：`useState(boardsData)`；`boardsRef` 同步最新值；`boardsError` / `boardsLoading`；
- `notes`：`useState(notesData)`；`notesError` / `notesLoading`；
- `focusBoardId`：`useState(focusBoardId ?? null)`；
- `tabErrors` 或统一 loading/error：按组处理即可（见下）。

挂载与订阅（effect）：

- 挂载时 `setActiveWorkbenchTab(initialTab)`；卸载 cleanup `setActiveWorkbenchTab(null)`；
- `subscribeWorkbenchTabSwitch` → `switchTab(detail.tab, detail.focusBoardId)`；
- 滚动位置保存/恢复：
  - `useEffect` 注册 `window` 的 `scroll` 监听，把 `window.scrollY` 存入 `scrollPosRef.current[activeTabRef.current]`；
  - 切换 tab 后 `requestAnimationFrame(() => window.scrollTo(0, scrollPosRef.current[nextTab] ?? 0))`。

`switchTab(tab, nextFocusBoardId?)`：

1. 相同 tab 且没传新 `focusBoardId` → 返回；传了则只更新 `focusBoardId`；
2. `setActiveTab(tab)`、`setActiveWorkbenchTab(tab)`；
3. 若 `nextFocusBoardId !== undefined` → `setFocusBoardId(nextFocusBoardId)`；
4. 若 `!visited[tab]`（首次激活）：
   - `setVisited(prev => ({ ...prev, [tab]: true }))`；
   - 组数据刷新（`ensureGroupData(tab)`）：
     - 板块组（discover/tracked/watch）：调用 Server Action `loadBoardsTabDataAction()` → 成功 `setBoards(next)`；失败设置 `boardsError` 并在该 tab 显示错误 + 「重试」按钮（重试再次调用）。
     - 复盘组（notes）：调用 `loadNotesTabDataAction()` → 成功 `setNotes(next)`；失败同上。
   - 注意：**入口 tab 的数据由 Server 页面直接传入，首次进入不发 action**；只有切到"另一个 tab"时才是首次激活，需要现查该组最新数据。若同组已加载（如 discover→tracked），仍重查一次以保证发现/跟踪互相操作后的数据最新（只在每个 tab 第一次激活时发生一次，之后切回不再请求）。
   - 刷新数据后，已挂载组内组件（如 discover 已挂载后再首次打开 tracked）会收到新的 props；已挂载组件的内部状态不受影响（组件用 `useState(initialX)` 只认首值，props 仅用于派生 `useMemo`），按现状行为无需额外同步（见"边界"）。
5. 恢复滚动位置。

渲染：

```tsx
<div className="relative min-w-0">
  {WORKBENCH_TABS.map(({ key }) => {
    if (!visited[key]) return null;
    const isActive = key === activeTab;
    return (
      <div
        key={key}
        inert={!isActive}
        aria-hidden={!isActive}
        className={
          isActive
            ? "min-w-0"
            : "pointer-events-none invisible absolute left-0 top-0 w-full"
        }
      >
        {renderTab(key)}
      </div>
    );
  })}
</div>
```

`renderTab(key)`：

- `discover` / `tracked` / `watch`：
  - `boardsError` 时渲染错误块（红字 + 重试按钮调用 `ensureGroupData(key, true)`），无数据显示时渲染 `loading.tsx` 风格骨架（`h-[420px] animate-pulse rounded-lg ...`）；
  - `boards` 就绪后：
    - `discover` → `<BoardDiscoveryWorkbench registry={boards.registry} boardStocks={boards.boardStocks} stockPricesByDay={boards.stockPricesByDay} trackedSourceBoardKeys={boards.trackedSourceBoardKeys} trackedBoardIdBySource={boards.trackedBoardIdBySource} userId={boards.userId} />`
    - `tracked` → `<TrackedBoardsWorkbench initialBoards={boards.trackedBoards} initialStocks={boards.trackedStocks} stockPricesByDay={boards.stockPricesByDay} baseBoardStocks={boards.boardStocks} initialMarks={boards.initialMarks} initialStages={boards.initialStages} initialStockOrder={boards.initialStockOrder} userId={boards.userId} focusBoardId={focusBoardId ?? undefined} />`
    - `watch` → `Object.keys(boards.stockPricesByDay).length === 0` 时渲染原来 watch 页的「暂无盘后数据」块，否则 `<WatchAssistant trackedBoards={boards.trackedBoards} trackedStocks={boards.trackedStocks} stockPricesByDay={boards.stockPricesByDay} initialMarks={boards.initialMarks} userId={boards.userId} latestDate={boards.latestTradeDate ?? ""} />`
- `notes`：`notesError` → 错误块；`notes` 为空 → 骨架；否则 `<DailyNotesWorkbench userId={notes.userId} storage={notes.storage} initialDate={notes.initialDate} initialNote={notes.initialNote} noteDates={notes.noteDates} />`。

`boards`/`notes` 用 `useState` 初始化传入的 props；后续 action 返回后 `setBoards(next)`。注意 `DailyNotesWorkbench` 的 `initialDate` 等只在首次挂载生效（它内部自己管 date 状态），首次激活 notes 时若入口 URL 带 `?date=`，容器在入口为 notes 时使用服务端传的 `notesData`（含该日期）；从其它 tab 切到 notes 时 action 返回今天的 `initialDate`。

### 4. Server Action：新建 `src/app/workbench/tabs-actions.ts`（`"use server"`）

```ts
"use server";
import { loadBoardsWorkspaceData, type BoardsWorkspaceData } from "@/lib/boards/queries";
import { loadNotesWorkspaceData, type NotesWorkspaceData } from "@/lib/notes/server";
import { todayShanghaiDate } from "@/lib/notes/daily-notes";

export async function loadBoardsTabDataAction(): Promise<BoardsWorkspaceData> {
  return await loadBoardsWorkspaceData();
}

export async function loadNotesTabDataAction(): Promise<NotesWorkspaceData> {
  return await loadNotesWorkspaceData(todayShanghaiDate());
}
```

- 每次调用是新的服务端请求，走用户会话 + RLS，现查 Supabase，无跨请求缓存；与页面加载同样的数据权限。
- 未配置 Supabase 时 loaders 自身降级返回空数据（与现有页面行为一致），不额外抛错。

### 5. 4 个页面改为薄壳（保留各自 `export const dynamic = "force-dynamic"`）

- `src/app/workbench/discover/page.tsx`：

```tsx
const boardsData = await loadBoardsWorkspaceData();
return <WorkbenchTabs initialTab="discover" boardsData={boardsData} notesData={null} />;
```

- `src/app/workbench/tracked/page.tsx`：读 `searchParams.board` 得 `focusBoardId`；`const boardsData = await loadBoardsWorkspaceData();` → `<WorkbenchTabs initialTab="tracked" boardsData={boardsData} notesData={null} focusBoardId={focusBoardId} />`。
- `src/app/workbench/watch/page.tsx`：`const boardsData = await loadBoardsWorkspaceData();` → `<WorkbenchTabs initialTab="watch" boardsData={boardsData} notesData={null} />`（「暂无盘后数据」判断移入容器）。
- `src/app/workbench/notes/page.tsx`：保留 `metadata`；读 `searchParams.date`，`resolveInitialNoteDate`；`const notesData = await loadNotesWorkspaceData(initialDate);` → `<WorkbenchTabs initialTab="notes" boardsData={null} notesData={notesData} />`。
- 保留 `loading.tsx`（首次整页进入时仍短暂显示骨架）。

### 6. 改造 `src/components/workbench/WorkbenchShell.tsx`

- `NAV_ITEMS` 每项加 `tab: WorkbenchTabKey`（discover/tracked/notes/watch 对应）。
- `const activeTab = useActiveWorkbenchTab();`；`const pathnameTab = pathnameToWorkbenchTab(pathname);`
- 导航项渲染：
  - `active`：`activeTab ? activeTab === item.tab : pathname === item.href || pathname.startsWith(`${item.href}/`)`；即在工作台容器内时按客户端激活 tab 高亮，在 profile/docs 等页面时按 pathname 高亮。
  - 点击：在容器内（`activeTab !== null`）时阻止默认跳转并 `switchWorkbenchTab({ tab: item.tab })`；不在容器内（如当前在 `/workbench/profile`）时使用正常 `<Link>` 跳转到对应路由（首次加载该 tab）。
  - 实现方式：`<Link href={item.href} onClick={(e) => { if (activeTab) { e.preventDefault(); switchWorkbenchTab({ tab: item.tab }); } }}>`。
- 顶部栏 `TimeRangeControl` 的显示条件改为按激活 tab 判断：`const headerTab = activeTab ?? pathnameTab;`，当 `headerTab === "discover" || headerTab === "tracked"` 时显示 `<TimeRangeControl />`（其余沿用原逻辑，echelon 重定向不变）。
- 顶部栏不新增刷新按钮（本次只做保活）。

### 7. 跨 tab 链接改造

- `src/components/BoardDiscoveryWorkbench.tsx`：
  - Props 新增 `onViewTracked?: (boardId?: string) => void`；
  - 删除 `useRouter`/`router`（231 行 `router.push(id ? ... : "/workbench/tracked")` → `onViewTracked?.(id)`）；
  - 容器传入 `onViewTracked={(id) => switchTab("tracked", id ?? null)}`（`switchTab` 支持传 `focusBoardId`）；
  - "跟踪"按钮的置灰/已跟踪状态继续用 `trackedSourceBoardKeys`/`trackedBoardIdBySource`（现有逻辑不变；新增跟踪后由本组件自身 `localSourceKeys`/`localBoardIds` 乐观更新）。
- `src/components/TrackedBoardsWorkbench.tsx`：
  - 2 处 `<Link href="/workbench/discover">`（约 1162、1204 行）改为 `<a href="/workbench/discover" onClick={(e) => { e.preventDefault(); onViewDiscover?.(); }} className="...原样式...">`；Props 新增 `onViewDiscover?: () => void`，容器传 `() => switchTab("discover")`；
  - `focusBoardId` prop：仍由第 1103 行 `focusKey` 计算传入 EchelonGrid；容器切换时传新的 `focusBoardId` 会使 `focusKey` 变化，`EchelonGrid` 的 `focusBoardKey` effect（`EchelonGrid.tsx:499-514`）会自动展开并滚动定位。若同 id 连续触发想要再次定位，可在容器侧用 `focusKey` 附序号或用 effect 复位；按最小改动保持现状（换 id 触发即可）。
- `src/components/watch/WatchAssistant.tsx`：533 行 `<Link href="/workbench/tracked">` 改为 `<a href="/workbench/tracked" onClick={(e) => { e.preventDefault(); switchWorkbenchTab({ tab: "tracked" }); }} ...>`（从 `@/lib/workbench-tabs` 引入 `switchWorkbenchTab`）。
- 不在工作台容器内的 `/workbench`、`/workbench/echelon` 重定向、`/login`、落地页等链接保持原样。

## 边界与假设

- **地址栏不随 tab 切换变化**：进入时是什么路径就保持什么路径；刷新页面回到该路径对应的 tab（其它 tab 重新懒加载）。这是客户端 Tabs 保活的正统取舍，用户已确认。
- **不做跨请求数据缓存、不做自动失效/刷新**：每个 tab 第一次打开时现查一次 Supabase（入口 tab 由服务端页面查，其它 tab 首次激活时由 Server Action 查）；已激活的 tab 再切回不请求；要拿最新行情/数据刷新整页即可。
- **同组数据刷新对已挂载组件的影响**：首次激活 tracked 时重新查到的新 `boards` 会作为新 props 传给已挂载的 discover（`trackedSourceBoardKeys` 等会更新，内部筛选/关键词等 state 保留）；`TrackedBoardsWorkbench` 的 `initialBoards/initialStocks` 只在挂载时作为 state 初值，之后不影响已挂载状态。发现页跟踪 → 首次打开跟踪页能看到新板块；跟踪页改跟踪 → 首次打开盯盘助手能看到新数据。
- 隐藏面板用 `invisible + absolute`（非 `display:none`）保留内部布局与滚动；`inert` / `aria-hidden` 防止隐藏内容获得焦点或被读屏朗读；`relative` 容器避免隐藏面板撑出文档高度。
- 打开中的弹窗（管理股票、合并板块）在切走再回来时仍在——保活预期行为；`EchelonGrid` 合并配置变化时仍按现有 `key` 重挂载网格（`TrackedBoardsWorkbench.tsx:1220-1230`），不变。
- `BoardDiscoveryWorkbench` 的"跟踪"会写 DB；本次不加自动刷新，若用户在发现页跟踪后首次打开跟踪页，因首次激活会现查，能看到新板块；若跟踪页此前已打开过，则切回时不会自动出现新板块（保活不做刷新）——可接受，符合"只做保活、不做刷新"。
- 每日复盘 `?date=` 深链：直接访问 `/workbench/notes?date=YYYY-MM-DD` 时页面用该日期加载；工作台内从其它 tab 切到 notes 时用今天日期（不复用如果 URL 里带 date 的情况——入口是 discover 路径无 date 参数，符合现状）。
- 文档标题（metadata）随真实路由变化，客户端切 tab 不改 document.title（不影响功能）。

## 涉及文件清单

新增：
- `src/lib/workbench-tabs.ts`
- `src/lib/notes/server.ts`（`server-only`）
- `src/components/workbench/WorkbenchTabs.tsx`
- `src/app/workbench/tabs-actions.ts`（Server Action）

修改：
- `src/lib/boards/queries.ts`（抽取 `fetchUserTrackedData`、新增 `loadBoardsWorkspaceData`、删未用 `loadBoardDiscoveryPageData`）
- `src/app/workbench/discover/page.tsx`、`tracked/page.tsx`、`watch/page.tsx`、`notes/page.tsx`（薄壳）
- `src/components/workbench/WorkbenchShell.tsx`（tab 拦截、高亮、顶部栏判断）
- `src/components/BoardDiscoveryWorkbench.tsx`（去 router、`onViewTracked`）
- `src/components/TrackedBoardsWorkbench.tsx`（`onViewDiscover`、去板块发现链接）
- `src/components/watch/WatchAssistant.tsx`（去跟踪链接改客户端切换）

不改动：
- `WorkbenchShell` 之外的 layout、`middleware.ts`、`loading.tsx`、API 路由、数据库、`DailyNotesWorkbench.tsx`、`EchelonGrid.tsx`、`WatchWidget.tsx`。

## 验证步骤

1. `npx tsc --noEmit`、`npm run lint` 通过。
2. 登录后（`npm run dev`，DevTools Network 只看 Fetch/XHR）打开 `/workbench/discover`：
   - 初始 RSC 请求完成后，展开「周期演变图」、输入搜索关键词、滚动到中部；
   - 点左侧「板块跟踪」→ 无需整页导航，出现一次 `loadBoardsTabDataAction`（首次激活），随后显示跟踪页；再点回「板块发现」→ 无请求，关键词/展开状态/滚动位置保留；
   - 侧边栏高亮随激活 tab 变化，地址栏保持 `/workbench/discover`。
3. 在跟踪页折叠某板块、选「辨识度」筛选、打开一次「合并板块」弹窗后关闭，切到「每日复盘」再切回 → 状态全部保留且无新请求。
4. 在每日复盘编辑内容（出现本地已保存状态）→ 切到「盯盘助手」（首次激活出现请求与短暂骨架）→ 切回复盘：内容、日期、状态栏仍在；再切到盯盘助手→折返不重置。
5. 从发现页点某已跟踪板块的「已跟踪/查看」→ 切到跟踪 tab 并定位到该板块（`focusBoardId` 经 `switchTab` 传入，`EchelonGrid` 自动展开滚动）；直接访问 `/workbench/tracked?board=<id>` 首次加载也能定位。
6. 在发现页对某板块点「跟踪」→ 提示成功；若跟踪 tab 尚未打开过，点「板块跟踪」首次激活会现查，新板块出现；若已打开过，点过去不会自动出现（符合本次不做刷新）。
7. 刷新页面：回到地址栏路径对应的 tab（如入口是 discover 则显示 discover）；直接访问 `/workbench/notes?date=YYYY-MM-DD`、`/workbench/watch` 都能正常首屏加载对应 tab 数据；`/workbench`、`/workbench/echelon` 重定向正常。
8. 非保活页面：点个人头像进 `/workbench/profile` 正常显示；此时侧边栏按 pathname 高亮，点任一 tab 走正常路由加载（`activeTab` 为 null）；`/workbench/docs` 不受影响。
9. 回归：跟踪页内合并/取消合并板块仍会按现有 key 重挂载网格；日报编辑器、盯盘小窗功能正常。
