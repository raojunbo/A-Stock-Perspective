import type { Metadata } from "next";

export const metadata: Metadata = { title: "复盘笔记 · A股超短大局观" };

const FEATURES = [
  { title: "每日复盘文章", description: "记录并撰写当天的复盘内容" },
  { title: "导出复盘文章", description: "导出为自媒体文章格式" },
  { title: "导出短视频内容", description: "导出短视频口播文案" },
];

export default function WorkbenchNotesPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-base font-semibold text-ink">复盘笔记</h1>
        <p className="text-xs text-inkDim">每日复盘文章与内容导出 · 功能开发中</p>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        {FEATURES.map((feature) => (
          <div
            key={feature.title}
            className="rounded-lg border border-line bg-canvas px-5 py-4"
          >
            <h2 className="text-sm font-semibold text-ink">{feature.title}</h2>
            <p className="mt-1.5 text-xs leading-6 text-inkMuted">{feature.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
