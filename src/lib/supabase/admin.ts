import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * 服务端管理客户端（service_role，绕过 RLS）。
 * 仅用于盘后作业/强制重建读写板块库、成员表与每日行情；页面读取走 createClient()（SSR + RLS）。
 * 未配置环境变量时返回 null，由调用方降级为跳过数据库读写。
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    return null;
  }

  return createSupabaseClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
