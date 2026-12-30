import { weekdayLabelOf } from "@/lib/notes/daily-notes";

/** 每日复盘固定模板：当天没有笔记时自动填入，标题行带日期与星期 */
export function buildDailyTemplate(date: string): string {
  return `# ${date}（${weekdayLabelOf(date)}）复盘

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
`;
}
