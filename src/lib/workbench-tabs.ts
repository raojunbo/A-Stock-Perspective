"use client";

import { useSyncExternalStore } from "react";

/** 工作台左侧 4 个保活 tab */
export type WorkbenchTabKey = "discover" | "tracked" | "notes" | "watch";

export const WORKBENCH_TABS: {
  key: WorkbenchTabKey;
  href: string;
  label: string;
}[] = [
  { key: "discover", href: "/workbench/discover", label: "板块发现" },
  { key: "tracked", href: "/workbench/tracked", label: "板块跟踪" },
  { key: "notes", href: "/workbench/notes", label: "每日复盘" },
  { key: "watch", href: "/workbench/watch", label: "盯盘助手" },
];

/** 路径 -> tab；不在 4 个保活路由内返回 null */
export function pathnameToWorkbenchTab(pathname: string): WorkbenchTabKey | null {
  const matched = WORKBENCH_TABS.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`)
  );
  return matched?.key ?? null;
}

export type SwitchTabDetail = {
  tab: WorkbenchTabKey;
  /** 切到板块跟踪并定位到某个跟踪板块 */
  focusBoardId?: string | null;
};

const SWITCH_EVENT = "astp-workbench-switch-tab";

/** 请求客户端 Tabs 容器切换 tab（容器未挂载时无效果） */
export function switchWorkbenchTab(detail: SwitchTabDetail): void {
  window.dispatchEvent(new CustomEvent<SwitchTabDetail>(SWITCH_EVENT, { detail }));
}

export function subscribeWorkbenchTabSwitch(
  handler: (detail: SwitchTabDetail) => void
): () => void {
  const listener = (event: Event) => {
    handler((event as CustomEvent<SwitchTabDetail>).detail);
  };
  window.addEventListener(SWITCH_EVENT, listener);
  return () => window.removeEventListener(SWITCH_EVENT, listener);
}

let activeTab: WorkbenchTabKey | null = null;
const activeTabListeners = new Set<() => void>();

/** 由 Tabs 容器在挂载/切换/卸载时写入；null 表示当前不在保活容器内 */
export function setActiveWorkbenchTab(tab: WorkbenchTabKey | null): void {
  if (activeTab === tab) return;
  activeTab = tab;
  for (const listener of activeTabListeners) listener();
}

export function getActiveWorkbenchTab(): WorkbenchTabKey | null {
  return activeTab;
}

export function subscribeActiveWorkbenchTab(handler: () => void): () => void {
  activeTabListeners.add(handler);
  return () => activeTabListeners.delete(handler);
}

const getServerSnapshot = (): WorkbenchTabKey | null => null;

/** 当前激活 tab；服务端渲染与首次 hydration 返回 null，挂载后由容器写入 */
export function useActiveWorkbenchTab(): WorkbenchTabKey | null {
  return useSyncExternalStore(
    subscribeActiveWorkbenchTab,
    getActiveWorkbenchTab,
    getServerSnapshot
  );
}
