import { isDevAuthBypassEnabled, isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../actions";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const devBypass = isDevAuthBypassEnabled();
  let email = "本地开发";
  let provider = "本地开发绕过";
  let joinedAt: string | null = null;

  if (!devBypass && isSupabaseConfigured()) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      email = user.email ?? "Supabase 用户";
      const rawProvider = user.app_metadata?.provider;
      provider =
        typeof rawProvider === "string" && rawProvider
          ? rawProvider === "email"
            ? "邮箱密码"
            : rawProvider
          : "Supabase";
      joinedAt = user.created_at ? user.created_at.slice(0, 10) : null;
    }
  }

  return (
    <section className="max-w-xl">
      <header className="mb-5">
        <h1 className="text-lg font-semibold tracking-tight text-ink">个人信息</h1>
        <p className="mt-1 text-xs leading-relaxed text-inkMuted">
          当前工作台账号与本地数据说明。
        </p>
      </header>

      <div className="overflow-hidden rounded-lg border border-line bg-canvas">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-line text-sm font-semibold text-ink">
            {devBypass ? "DEV" : email.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-ink" title={email}>
              {email}
            </p>
            <p className="mt-0.5 text-[11px] text-inkDim">{provider}</p>
          </div>
        </div>

        <dl className="space-y-3 px-5 py-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-inkMuted">登录方式</dt>
            <dd className="text-ink">{provider}</dd>
          </div>
          {joinedAt ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-inkMuted">注册时间</dt>
              <dd className="text-ink">{joinedAt}</dd>
            </div>
          ) : null}
          <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-inkMuted">本地数据</dt>
            <dd className="text-right text-ink">
              辨识度标记、题材大小标记保存在当前浏览器，暂不同步到云端。
            </dd>
          </div>
        </dl>

        {!devBypass ? (
          <div className="border-t border-line px-5 py-4">
            <form action={signOut}>
              <button
                type="submit"
                className="rounded-md border border-line px-3 py-2 text-xs text-inkMuted hover:bg-surface hover:text-ink"
              >
                退出登录
              </button>
            </form>
          </div>
        ) : null}
      </div>
    </section>
  );
}
