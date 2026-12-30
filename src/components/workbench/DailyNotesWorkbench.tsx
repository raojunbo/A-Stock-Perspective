"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyRichText } from "@/lib/notes/clipboard";
import {
  formatNoteTitle,
  imageToDataUri,
  isValidNoteDate,
  loadLocalNotes,
  loadRemoteNote,
  saveLocalNote,
  saveRemoteNote,
  shiftDate,
  todayShanghaiDate,
  type DailyNote,
  type NotesStorage,
} from "@/lib/notes/daily-notes";
import { buildDailyTemplate } from "@/lib/notes/template";
import { buildWeChatHtml } from "@/lib/notes/wechat";

// CodeMirror 不能在服务端执行，编辑器只在浏览器端加载
const DailyNoteEditor = dynamic(
  () => import("./DailyNoteEditor").then((mod) => mod.DailyNoteEditor),
  {
    ssr: false,
    loading: () => <div className="h-[70vh] rounded-lg border border-line bg-canvas" />,
  }
);

type Props = {
  /** 登录用户 id；本地开发绕过登录时为 null */
  userId: string | null;
  /** 由服务端按用户能力决定：cloud 可手动存云端，local 只存当前浏览器 */
  storage: NotesStorage;
  initialDate: string;
  initialNote: DailyNote | null;
  noteDates: string[];
};

/** 本地自动保存状态（所有用户都写本地草稿） */
type LocalStatus = "idle" | "dirty" | "saving" | "saved" | "quota";
/** 云端保存状态（仅开通 cloud_notes 的用户，只手动保存） */
type CloudStatus = "clean" | "dirty" | "saving" | "error";

const AUTOSAVE_DELAY_MS = 800;
const NOTICE_DURATION_MS = 3000;

const LOCAL_STATUS_TEXT: Record<LocalStatus, string> = {
  idle: "编辑后自动保存到本地",
  dirty: "未保存的更改",
  saving: "本地保存中…",
  saved: "本地已保存",
  quota: "本地保存失败：浏览器存储空间不足",
};

const TOOLBAR_BUTTON =
  "rounded-md border border-line bg-canvas px-3 py-2 text-xs text-inkMuted transition-colors hover:bg-surface hover:text-ink disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY_BUTTON =
  "rounded-md bg-accent px-4 py-2 text-xs font-semibold text-onAccent transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-60";

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function toMs(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value.includes("T") ? value : value.replace(" ", "T"));
  return Number.isFinite(ms) ? ms : 0;
}

function NavButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={TOOLBAR_BUTTON}>
      {children}
    </button>
  );
}

export function DailyNotesWorkbench({
  userId,
  storage,
  initialDate,
  initialNote,
  noteDates,
}: Props) {
  const today = useMemo(() => todayShanghaiDate(), []);
  const remoteUserId = storage === "cloud" && userId ? userId : null;
  // 本地笔记按用户隔离；开发绕过模式统一归到 dev
  const localOwnerId = userId ?? "dev";

  const initialContent = useMemo(
    () => (initialNote ? initialNote.content : buildDailyTemplate(initialDate)),
    [initialDate, initialNote]
  );

  const [date, setDate] = useState(initialDate);
  const [content, setContent] = useState(initialContent);
  const [localStatus, setLocalStatus] = useState<LocalStatus>("idle");
  const [localSavedAt, setLocalSavedAt] = useState<string | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>("clean");
  const [cloudSavedAt, setCloudSavedAt] = useState<string | null>(
    initialNote?.updatedAt ?? null
  );
  const [savedDates, setSavedDates] = useState<string[]>(noteDates);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  const contentRef = useRef(content);
  const dateRef = useRef(date);
  const localDirtyRef = useRef(false);
  /** 最近一次与云端同步的内容；云端无记录时为当日模板，作为判断是否有未保存修改的基准 */
  const cloudContentRef = useRef(initialContent);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 本地保存串行执行，避免旧内容晚于新内容写入
  const localChainRef = useRef<Promise<void>>(Promise.resolve());
  const cloudSavingRef = useRef(false);

  const showNotice = useCallback((text: string, error = false) => {
    setNotice({ text, error });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), NOTICE_DURATION_MS);
  }, []);

  /** 本地自动保存：所有用户的可编辑内容都会防抖后写入 localStorage 草稿 */
  const flushLocal = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const run = async () => {
      if (!localDirtyRef.current) return;
      const noteDate = dateRef.current;
      const noteContent = contentRef.current;
      localDirtyRef.current = false;
      setLocalStatus("saving");
      const now = new Date().toISOString();
      const ok = saveLocalNote(localOwnerId, {
        noteDate,
        content: noteContent,
        updatedAt: now,
      });
      if (!ok) {
        localDirtyRef.current = true;
        setLocalStatus("quota");
        return;
      }
      setLocalSavedAt(now);
      setLocalStatus(localDirtyRef.current ? "dirty" : "saved");
      setSavedDates((prev) =>
        prev.includes(noteDate)
          ? prev
          : [noteDate, ...prev].sort((a, b) => b.localeCompare(a))
      );
    };
    localChainRef.current = localChainRef.current.then(run, run);
    await localChainRef.current;
  }, [localOwnerId]);

  /** 手动保存到云端：仅开通 cloud_notes 的用户可用，不再自动保存云端 */
  const saveCloud = useCallback(async () => {
    if (!remoteUserId || cloudSavingRef.current) return;
    cloudSavingRef.current = true;
    const noteDate = dateRef.current;
    const noteContent = contentRef.current;
    setCloudStatus("saving");
    await flushLocal();
    try {
      await saveRemoteNote(remoteUserId, {
        noteDate,
        content: noteContent,
        updatedAt: null,
      });
    } catch (err) {
      cloudSavingRef.current = false;
      console.warn("[daily-notes] 云端保存失败", err);
      setCloudStatus("error");
      showNotice("云端保存失败，请重试", true);
      return;
    }
    cloudSavingRef.current = false;
    // 保存期间若已切到别的日期，不影响当前页面状态
    if (dateRef.current !== noteDate) {
      showNotice("已保存到云端");
      return;
    }
    cloudContentRef.current = noteContent;
    setCloudSavedAt(new Date().toISOString());
    setCloudStatus(contentRef.current !== noteContent ? "dirty" : "clean");
    showNotice("已保存到云端");
  }, [flushLocal, remoteUserId, showNotice]);

  const handleChange = useCallback(
    (value: string) => {
      // 切换日期时 value 属性变化会让编辑器回传同一内容，不算用户修改
      if (value === contentRef.current) return;
      contentRef.current = value;
      setContent(value);
      localDirtyRef.current = true;
      setLocalStatus("dirty");
      if (remoteUserId && !cloudSavingRef.current) {
        setCloudStatus(value === cloudContentRef.current ? "clean" : "dirty");
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void flushLocal();
      }, AUTOSAVE_DELAY_MS);
    },
    [flushLocal, remoteUserId]
  );

  const switchDate = useCallback(
    async (target: string) => {
      if (!isValidNoteDate(target) || target === dateRef.current) return;
      await flushLocal();
      setLoading(true);

      const template = buildDailyTemplate(target);
      const localNotes = loadLocalNotes(localOwnerId);
      const localNote = localNotes[target] ?? null;

      let nextContent = template;
      let nextLocalStatus: LocalStatus = "idle";
      let nextLocalSavedAt: string | null = null;
      let nextCloudStatus: CloudStatus = "clean";
      let nextCloudSavedAt: string | null = null;
      let cloudBase = template;

      if (remoteUserId) {
        let cloudNote: DailyNote | null = null;
        try {
          cloudNote = await loadRemoteNote(remoteUserId, target);
        } catch (err) {
          console.warn("[daily-notes] 加载云端笔记失败", err);
          showNotice("加载云端笔记失败，请重试", true);
        }
        if (cloudNote) {
          cloudBase = cloudNote.content;
          nextCloudSavedAt = cloudNote.updatedAt;
        }
        // 本地草稿比云端新时优先草稿（未手动保存到云端的修改不会丢）
        const localNewer =
          Boolean(localNote) &&
          (!cloudNote || toMs(localNote?.updatedAt) > toMs(cloudNote.updatedAt));
        if (localNewer && localNote) {
          nextContent = localNote.content;
          nextLocalSavedAt = localNote.updatedAt;
          nextLocalStatus = "saved";
        } else if (cloudNote) {
          nextContent = cloudNote.content;
        }
        nextCloudStatus = nextContent !== cloudBase ? "dirty" : "clean";
      } else if (localNote) {
        nextContent = localNote.content;
        nextLocalSavedAt = localNote.updatedAt;
        nextLocalStatus = "saved";
      }

      dateRef.current = target;
      contentRef.current = nextContent;
      cloudContentRef.current = cloudBase;
      localDirtyRef.current = false;
      setDate(target);
      setContent(nextContent);
      setLocalStatus(nextLocalStatus);
      setLocalSavedAt(nextLocalSavedAt);
      setCloudStatus(nextCloudStatus);
      setCloudSavedAt(nextCloudSavedAt);
      setLoading(false);
      window.history.replaceState(null, "", `/workbench/notes?date=${target}`);
    },
    [flushLocal, localOwnerId, remoteUserId, showNotice]
  );

  // 挂载时合并本地草稿：历史日期列表 + 当前日期优先读取本地草稿
  useEffect(() => {
    const notes = loadLocalNotes(localOwnerId);
    setSavedDates((prev) =>
      [...new Set([...prev, ...Object.keys(notes)])].sort((a, b) => b.localeCompare(a))
    );
    if (localDirtyRef.current) return;
    const localNote = notes[dateRef.current];
    if (!localNote) return;
    if (remoteUserId) {
      // 云端用户：服务端已带回云端正文，草稿不晚于云端时不覆盖
      const cloudTime = toMs(initialNote?.updatedAt);
      if (initialNote && toMs(localNote.updatedAt) <= cloudTime) return;
      contentRef.current = localNote.content;
      setContent(localNote.content);
      setLocalStatus("saved");
      setLocalSavedAt(localNote.updatedAt);
      setCloudStatus(localNote.content !== cloudContentRef.current ? "dirty" : "clean");
      return;
    }
    contentRef.current = localNote.content;
    setContent(localNote.content);
    setLocalStatus("saved");
    setLocalSavedAt(localNote.updatedAt);
  }, [initialNote, localOwnerId, remoteUserId]);

  // 离开页面时清掉防抖定时器，并把未落盘的本地草稿补存一次（不自动保存云端）
  useEffect(() => {
    const chain = localChainRef;
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      chain.current = chain.current.then(() => flushLocal());
    };
  }, [flushLocal]);

  const handleUploadImg = useCallback(
    async (files: File[], callback: (urls: string[]) => void) => {
      try {
        const urls = await Promise.all(files.map(imageToDataUri));
        callback(urls);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "图片插入失败", true);
      }
    },
    [showNotice]
  );

  const handleCopyWeChat = useCallback(async () => {
    const markdown = contentRef.current;
    const ok = await copyRichText(buildWeChatHtml(markdown), markdown);
    showNotice(ok ? "已复制，请到公众号编辑器粘贴" : "复制失败，请重试", !ok);
  }, [showNotice]);

  const handleDownload = useCallback(() => {
    const blob = new Blob([contentRef.current], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `复盘-${dateRef.current}.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }, []);

  const handleEditorSave = useCallback(() => {
    if (remoteUserId) void saveCloud();
    else void flushLocal();
  }, [flushLocal, remoteUserId, saveCloud]);

  const localStatusText =
    localStatus === "saved" && localSavedAt
      ? `${LOCAL_STATUS_TEXT.saved} ${formatTime(localSavedAt)}`
      : LOCAL_STATUS_TEXT[localStatus];
  const cloudStatusText =
    cloudStatus === "saving"
      ? "云端保存中…"
      : cloudStatus === "error"
        ? "云端保存失败，请重试"
        : cloudStatus === "dirty"
          ? "有未保存到云端的修改"
          : cloudSavedAt
            ? `云端已保存 ${formatTime(cloudSavedAt)}`
            : "尚未保存到云端";
  const cloudWarn = cloudStatus === "dirty" || cloudStatus === "error";
  const cloudStatusClass =
    cloudStatus === "error"
      ? "text-red-600 dark:text-red-300"
      : cloudStatus === "dirty"
        ? "text-amber-600 dark:text-accent"
        : "";
  const recentDates = savedDates.slice(0, 30);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-base font-semibold text-ink">每日复盘</h1>
          <p className="mt-1 text-xs text-inkDim">{formatNoteTitle(date)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {recentDates.length > 0 ? (
            <select
              aria-label="历史复盘"
              value={recentDates.includes(date) ? date : ""}
              onChange={(event) => {
                if (isValidNoteDate(event.target.value)) void switchDate(event.target.value);
              }}
              className="max-w-[9.5rem] rounded-md border border-line bg-canvas px-2 py-2 text-xs text-ink outline-none focus:border-amber-400"
            >
              <option value="">历史复盘（{recentDates.length}）</option>
              {recentDates.map((item) => (
                <option key={item} value={item}>
                  {formatNoteTitle(item)}
                </option>
              ))}
            </select>
          ) : null}
          <NavButton onClick={() => void switchDate(shiftDate(date, -1))}>前一天</NavButton>
          <input
            type="date"
            value={date}
            max={today}
            aria-label="选择复盘日期"
            onChange={(event) => {
              if (isValidNoteDate(event.target.value)) void switchDate(event.target.value);
            }}
            className="rounded-md border border-line bg-canvas px-2 py-2 text-xs text-ink outline-none focus:border-amber-400"
          />
          <NavButton
            onClick={() => void switchDate(shiftDate(date, 1))}
            disabled={date >= today}
          >
            后一天
          </NavButton>
          <NavButton onClick={() => void switchDate(today)} disabled={date === today}>
            今天
          </NavButton>
        </div>
      </header>

      <section className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-inkDim">
            <span className={localStatus === "quota" ? "text-red-600 dark:text-red-300" : ""}>
              {localStatusText}
            </span>
            <span>·</span>
            {remoteUserId ? (
              <span className={cloudStatusClass}>{cloudStatusText}</span>
            ) : (
              <span>保存在当前浏览器</span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {remoteUserId ? (
              <button
                type="button"
                onClick={() => void saveCloud()}
                disabled={cloudStatus === "saving"}
                className={cloudWarn ? PRIMARY_BUTTON : TOOLBAR_BUTTON}
              >
                {cloudStatus === "saving" ? "云端保存中…" : "保存到云端"}
              </button>
            ) : null}
            <button type="button" onClick={handleDownload} className={TOOLBAR_BUTTON}>
              下载 .md
            </button>
            <button type="button" onClick={() => void handleCopyWeChat()} className={PRIMARY_BUTTON}>
              复制公众号格式
            </button>
          </div>
        </div>

        {loading ? (
          <div className="h-[70vh] rounded-lg border border-line bg-canvas" />
        ) : (
          <DailyNoteEditor
            value={content}
            onChange={handleChange}
            onSave={handleEditorSave}
            onUploadImg={handleUploadImg}
          />
        )}
      </section>

      {notice ? (
        <div
          role="status"
          className={`fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md border px-3 py-2 text-xs leading-4 shadow-lg ${
            notice.error
              ? "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300"
              : "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {notice.text}
        </div>
      ) : null}
    </div>
  );
}
