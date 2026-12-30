"use client";

import { MdEditor } from "md-editor-rt";
import type { Themes, ToolbarNames } from "md-editor-rt";
import { useEffect, useState } from "react";
import "md-editor-rt/lib/style.css";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onUploadImg: (files: File[], callback: (urls: string[]) => void) => void;
};

// 数字 0 为工具栏分隔线
const TOOLBARS: ToolbarNames[] = [
  "bold",
  "italic",
  "strikeThrough",
  "title",
  "quote",
  "unorderedList",
  "orderedList",
  "table",
  "codeRow",
  "link",
  "image",
  0,
  "revoke",
  "next",
  "pageFullscreen",
  "preview",
];

function readTheme(): Themes {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function DailyNoteEditor({ value, onChange, onSave, onUploadImg }: Props) {
  const [theme, setTheme] = useState<Themes>("dark");

  // 跟随工作台 ThemeToggle 切换 <html class="dark">
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(readTheme());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  // 页面内全屏（pageFullscreen）时只在工作台主内容区铺满，保留左侧导航与顶部栏：
  // 根据工作台侧边栏 / 顶部栏的实际位置算出偏移，写入 CSS 变量供 globals.css 使用
  useEffect(() => {
    const root = document.getElementById("daily-note-editor");
    if (!root) return;
    const sync = () => {
      if (!root.classList.contains("md-editor-fullscreen")) return;
      const header = document.querySelector<HTMLElement>("[data-workbench-header]");
      const aside = document.querySelector<HTMLElement>("[data-workbench-aside]");
      const headerRect = header?.getBoundingClientRect();
      const asideRect = aside?.getBoundingClientRect();
      const top = headerRect ? Math.max(0, Math.min(headerRect.bottom, window.innerHeight)) : 0;
      // 桌面布局下侧边栏固定在左侧并占满整屏高度，窄屏下退化为顶部横条不占左侧宽度
      const sidebarFixed =
        asideRect !== undefined &&
        asideRect.top <= 0 &&
        asideRect.bottom >= window.innerHeight - 1 &&
        asideRect.right < window.innerWidth;
      const left = sidebarFixed && asideRect ? asideRect.right : 0;
      root.style.setProperty("--notes-fs-top", `${Math.round(top)}px`);
      root.style.setProperty("--notes-fs-left", `${Math.round(left)}px`);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

  return (
    <MdEditor
      id="daily-note-editor"
      value={value}
      onChange={onChange}
      onSave={onSave}
      onUploadImg={onUploadImg}
      theme={theme}
      language="zh-CN"
      previewTheme="default"
      toolbars={TOOLBARS}
      footers={[]}
      // 关闭未用到的扩展，避免编辑器从外部 CDN 加载 highlight.js / katex / prettier 等
      noMermaid
      noKatex
      noEcharts
      noHighlight
      noPrettier
      placeholder="写今天的复盘…（Ctrl+S 保存）"
      style={{ height: "70vh", borderRadius: 8 }}
    />
  );
}
