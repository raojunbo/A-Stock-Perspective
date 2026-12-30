import { createClient } from "@/lib/supabase/client";
import { shanghaiDateOf } from "@/lib/tracked-boards";

/**
 * 每日复盘笔记：开通 cloud_notes 能力的用户存 Supabase `user_daily_notes`，
 * 其他用户只保存在浏览器 localStorage（按用户隔离）。图片不走服务器，直接以 base64 内嵌在正文里。
 */

export type DailyNote = {
  noteDate: string;
  content: string;
  updatedAt: string | null;
};

/** cloud：云端保存；local：仅当前浏览器 */
export type NotesStorage = "cloud" | "local";

/** localStorage 键前缀，实际键为 `${DAILY_NOTE_STORAGE_KEY}:${ownerId}` */
export const DAILY_NOTE_STORAGE_KEY = "astp-daily-notes-v1";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const DAY_MS = 24 * 3600_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_WIDTH = 1600;

export function todayShanghaiDate(): string {
  return shanghaiDateOf(Date.now());
}

/** 上海时区自然日偏移（days 可为负） */
export function shiftDate(date: string, days: number): string {
  const ms = parseNoteDate(date);
  return ms === null ? "" : shanghaiDateOf(ms + days * DAY_MS);
}

export function isValidNoteDate(date: string): boolean {
  const ms = parseNoteDate(date);
  return ms !== null && shanghaiDateOf(ms) === date;
}

/** 返回上海时间当天 00:00 对应的时间戳；格式非法返回 null */
function parseNoteDate(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isNaN(ms) ? null : ms;
}

export function weekdayLabelOf(date: string): string {
  const ms = parseNoteDate(date);
  if (ms === null) return "";
  return WEEKDAYS[new Date(ms + 8 * 3600_000).getUTCDay()];
}

/** 如「12月30日 周三」 */
export function formatNoteTitle(date: string): string {
  const ms = parseNoteDate(date);
  if (ms === null) return date;
  const [, month, day] = date.split("-");
  return `${Number(month)}月${Number(day)}日 ${weekdayLabelOf(date)}`;
}

// ---------------------------------------------------------------------------
// 本地降级存储
// ---------------------------------------------------------------------------

export function loadLocalNotes(ownerId: string): Record<string, DailyNote> {
  if (typeof window === "undefined") return {};
  try {
    const storage = window.localStorage;
    const key = `${DAILY_NOTE_STORAGE_KEY}:${ownerId}`;
    // 早期版本的本地笔记不分用户，首次使用时迁到当前用户名下
    if (storage.getItem(key) === null && storage.getItem(DAILY_NOTE_STORAGE_KEY) !== null) {
      storage.setItem(key, storage.getItem(DAILY_NOTE_STORAGE_KEY) as string);
      storage.removeItem(DAILY_NOTE_STORAGE_KEY);
    }
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const notes: Record<string, DailyNote> = {};
    for (const [date, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const row = value as Record<string, unknown>;
      if (typeof row.content !== "string") continue;
      notes[date] = {
        noteDate: date,
        content: row.content,
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
      };
    }
    return notes;
  } catch {
    return {};
  }
}

/** 返回 false 表示浏览器存储空间不足（配额超限或隐私模式） */
export function saveLocalNote(ownerId: string, note: DailyNote): boolean {
  if (typeof window === "undefined") return false;
  try {
    const notes = loadLocalNotes(ownerId);
    notes[note.noteDate] = note;
    window.localStorage.setItem(`${DAILY_NOTE_STORAGE_KEY}:${ownerId}`, JSON.stringify(notes));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------

export async function saveRemoteNote(userId: string, note: DailyNote): Promise<void> {
  const { error } = await createClient()
    .from("user_daily_notes")
    .upsert(
      {
        user_id: userId,
        note_date: note.noteDate,
        content: note.content,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,note_date" }
    );
  if (error) throw error;
}

export async function loadRemoteNote(userId: string, date: string): Promise<DailyNote | null> {
  const { data, error } = await createClient()
    .from("user_daily_notes")
    .select("note_date,content,updated_at")
    .eq("user_id", userId)
    .eq("note_date", date)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as { note_date: string; content: string | null; updated_at: string | null };
  return { noteDate: row.note_date, content: row.content ?? "", updatedAt: row.updated_at };
}

// ---------------------------------------------------------------------------
// 本地图片 → base64 data URI
// ---------------------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片读取失败"));
    img.src = src;
  });
}

/**
 * 读取本地图片并转为 `data:image/jpeg;base64,...`：
 * 等比缩放到最大宽度 1600px，统一以 JPEG（quality 0.85）重新编码以控制体积。
 */
export async function imageToDataUri(file: File): Promise<string> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("图片过大：单张图片不能超过 5MB");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const ratio = img.naturalWidth > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.naturalWidth : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持图片处理");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
