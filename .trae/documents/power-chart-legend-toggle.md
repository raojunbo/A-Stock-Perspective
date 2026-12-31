# 周期演变图图例点击隐藏板块曲线

## Summary

在「周期演变图」下方的图例行中，支持点击某个板块（图例项）让它的曲线不参与图表绘制，再次点击恢复。隐藏仅作用于当前页面会话（不持久化），刷新或重新进入页面后恢复全部显示。

## Current State Analysis

- 图表组件：[PowerChart.tsx](src/components/PowerChart.tsx)
  - `buildOption(data, dark)` 将 `data.lines` 全量映射为 ECharts `series`，颜色按 `lines` 数组下标取 `PALETTE[index % PALETTE.length]`（第 97–115 行）。
  - 图例在第 184–208 行渲染，每个图例项是静态 `<span>`（圆点 + 板块名 + 龙头股名 + 累计涨幅），不可点击；末尾另有「共 X 个交易日」。
  - `useEffect` 依赖 `[active, data, lines.length]`，数据/展开状态变化时用 `chart.setOption(buildOption(...), true)` 重绘（第 132–156 行）。
- 数据来源：[power-chart.ts](src/lib/power-chart.ts) 的 `buildPowerChart` 输出 `{ days, lines }`，`PowerLine.key` 为分组 key（板块实例 / 合并组 key），可作为隐藏状态的稳定标识。
- 调用方：仅 [EchelonGrid.tsx](src/components/EchelonGrid.tsx) 第 910–919 行计算 `powerData`，第 1661 行渲染 `<PowerChart data={powerData} title="周期演变图" active={showPower} />`；板块跟踪页与板块发现页都通过 EchelonGrid 使用该图表。
- 无需改数据层：隐藏只是客户端展示过滤，不影响 `buildPowerChart`、`maxLines` 选取与网格数据。

## Proposed Changes

### 修改 `src/components/PowerChart.tsx`（唯一代码改动文件）

1. **新增组件内隐藏状态**
   - `const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());`
   - `toggleLine(key)`：复制 Set，有则删、无则加。
   - 仅 `useState` 内存态，不写 localStorage / 不入库，刷新或离开页面即恢复。

2. **`buildOption` 支持隐藏集合**
   - 签名改为 `buildOption(data, dark, hiddenKeys: ReadonlySet<string>)`。
   - 生成 `series` 时先按原始下标保留颜色：`lines.map((line, index) => ({ line, index })).filter(({ line }) => !hiddenKeys.has(line.key))`，再用原 `index` 取 `PALETTE[index % PALETTE.length]`，保证隐藏某条线后其余曲线与图例圆点颜色不变。
   - Y 轴自动缩放、提示框（`trigger: "axis"`）天然只反映可见 series。

3. **`useEffect` 依赖加入 `hiddenKeys`**
   - `useEffect(..., [active, data, lines.length, hiddenKeys])`，每次切换隐藏状态重绘；沿用现有 `setOption(..., true)` 与 resize/主题监听逻辑。

4. **图例改为可点击按钮**
   - 图例行仍位于图表下方（第 184–208 行），每个图例项由 `<span>` 改为 `<button type="button">`：
     - `onClick={() => toggleLine(line.key)}`
     - `aria-pressed={!hidden}`，`title`：隐藏时为「点击恢复该板块曲线」，显示时为「点击隐藏该板块曲线」。
     - 样式：`flex items-center gap-1 cursor-pointer text-left text-[11px] transition-opacity hover:opacity-100`；隐藏态加 `opacity-40`，板块名 `line-through`。
     - 圆点：显示态按原颜色填充；隐藏态改为空心（`background: transparent`，`box-shadow: inset 0 0 0 1.5px ${color}`）。
   - 「共 X 个交易日」保持原样，不参与点击。

5. **全部隐藏时的提示**
   - 在 `lines.length > 0` 分支中计算 `allHidden = lines.every((line) => hiddenKeys.has(line.key))`。
   - 图表容器外套一层 `relative` 包裹层，`allHidden` 时在 `absolute inset-0` 居中显示不可点击的提示「已隐藏全部板块曲线，点击下方图例可恢复显示」；图表 DOM 始终保留，避免 ECharts 实例与容器解绑导致恢复时无法渲染；图例仍可点击恢复。

## Assumptions & Decisions

- 按用户确认：隐藏状态**仅当前会话**，不持久化（刷新、重新进入页面、合并配置变化导致 EchelonGrid 重挂载后均恢复全显）。
- 点击图例仅让该板块曲线不参与绘制（图例保留并置灰），不影响网格数据、板块列表、`maxLines` 截取逻辑；再次点击同一图例即恢复。
- 只改 `PowerChart.tsx`，不改 `lib/power-chart.ts`、`EchelonGrid.tsx` 及其他页面。

## Verification

1. `npx tsc --noEmit`、`npm run lint` 通过。
2. 浏览器中打开板块跟踪页，展开「周期演变图」：
   - 点击某个图例 → 对应曲线消失，Y 轴按剩余曲线缩放，提示框不再出现该系列，图例项变暗/空心/删除线；
   - 再次点击该图例 → 曲线恢复，且其余曲线颜色与隐藏前一致；
   - 点击隐藏多个/全部 → 全部隐藏时显示居中提示，图例仍可逐一点击恢复；
   - 刷新页面后隐藏状态清空，恢复显示全部曲线。
3. 回归：板块发现页展开周期演变图，图例点击行为一致；网格、切换时间范围、合并板块后图表正常工作。
