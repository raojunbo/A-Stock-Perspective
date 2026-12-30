import "server-only";
import {
  isValidNoteDate,
  todayShanghaiDate,
  type DailyNote,
  type NotesStorage,
} from "@/lib/notes/daily-notes";
import { isDevAuthBypassEnabled, isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/** user_capabilities 中对应云端复盘笔记的能力名 */
const CLOUD_NOTES_CAPABILITY = "cloud_notes";

export type NotesWorkspaceData = {
  userId: string | null;
  storage: NotesStorage;
  initialDate: string;
  initialNote: DailyNote | null;
  noteDates: string[];
};

/** 校验 ?date= 参数，非法或缺失时取上海时区今天 */
export function resolveInitialNoteDate(dateParam?: string | string[]): string {
  const requestedDate = Array.isArray(dateParam) ? dateParam[0] : dateParam;
  return requestedDate && isValidNoteDate(requestedDate)
    ? requestedDate
    : todayShanghaiDate();
}

/** 每日复盘工作台数据（按用户能力决定云端/本地，无跨请求缓存） */
export async function loadNotesWorkspaceData(
  initialDate: string
): Promise<NotesWorkspaceData> {
  let userId: string | null = null;
  let storage: NotesStorage = "local";
  let initialNote: DailyNote | null = null;
  let noteDates: string[] = [];

  if (!isDevAuthBypassEnabled() && isSupabaseConfigured()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      userId = user.id;

      // 云端笔记只对开通了 cloud_notes 能力的用户开放，普通用户仅本地保存
      const { data: capability, error: capabilityError } = await supabase
        .from("user_capabilities")
        .select("capability")
        .eq("user_id", user.id)
        .eq("capability", CLOUD_NOTES_CAPABILITY)
        .maybeSingle();
      if (capabilityError) {
        console.warn("[daily-notes] 读取用户能力失败：", capabilityError.message);
      }
      storage = capability ? "cloud" : "local";

      if (storage === "cloud") {
        // 正文可能内嵌 base64 图片，列表只取日期；当前日期的正文单独查一行
        const { data: rows, error: listError } = await supabase
          .from("user_daily_notes")
          .select("note_date,updated_at")
          .eq("user_id", user.id)
          .order("note_date", { ascending: false })
          .limit(365);
        if (listError) {
          console.warn("[daily-notes] 读取列表失败：", listError.message);
        } else {
          noteDates = rows.map((row: { note_date: string }) => row.note_date);
        }

        const { data: row, error: noteError } = await supabase
          .from("user_daily_notes")
          .select("note_date,content,updated_at")
          .eq("user_id", user.id)
          .eq("note_date", initialDate)
          .maybeSingle();
        if (noteError) {
          console.warn("[daily-notes] 读取正文失败：", noteError.message);
        } else if (row) {
          initialNote = {
            noteDate: row.note_date,
            content: row.content ?? "",
            updatedAt: row.updated_at,
          };
        }
      }
    }
  }

  return { userId, storage, initialDate, initialNote, noteDates };
}
