import Link from "next/link";
import { LoginForm } from "@/components/auth/LoginForm";
import { isDevAuthBypassEnabled, isSupabaseConfigured } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

type Props = {
  searchParams: Promise<{ next?: string | string[] }>;
};

function safeNextPath(value: string | string[] | undefined) {
  if (typeof value !== "string" || !value.startsWith("/workbench")) {
    return "/workbench";
  }
  return value;
}

export default async function LoginPage({ searchParams }: Props) {
  const { next } = await searchParams;
  const nextPath = safeNextPath(next);
  const devBypass = isDevAuthBypassEnabled();
  const configured = isSupabaseConfigured();

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <Link href="/" className="block text-center text-sm font-semibold text-ink">
          A-Stock <span className="text-accent">Perspective</span>
        </Link>
        <p className="mt-2 text-center text-xs text-inkDim">板块周期与短线情绪复盘</p>

        <div className="mt-8 rounded-xl border border-line bg-surface/30 p-6">
          <h1 className="text-xl font-semibold text-ink">进入工作台</h1>
          <p className="mt-2 text-xs leading-5 text-inkMuted">
            官网与功能页无需登录，工作台数据视图需要账号。
          </p>

          <div className="mt-6">
            {devBypass ? (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
                <p className="text-sm text-accent">本地开发鉴权已跳过</p>
                <p className="mt-2 text-xs leading-5 text-inkMuted">
                  DEV_SKIP_AUTH 仅在非生产环境生效。
                </p>
                <Link
                  href={nextPath}
                  className="mt-4 block rounded-md bg-accent px-4 py-2.5 text-center text-sm font-semibold text-onAccent hover:bg-accent/90"
                >
                  进入工作台
                </Link>
              </div>
            ) : configured ? (
              <LoginForm nextPath={nextPath} />
            ) : (
              <div className="rounded-lg border border-line bg-canvas p-4">
                <p className="text-sm text-ink">尚未配置 Supabase</p>
                <p className="mt-2 text-xs leading-5 text-inkMuted">
                  请填写 NEXT_PUBLIC_SUPABASE_URL 和 NEXT_PUBLIC_SUPABASE_ANON_KEY；本地仅查看界面时可设置 DEV_SKIP_AUTH=true。
                </p>
              </div>
            )}
          </div>
        </div>

        <p className="mt-5 text-center text-xs text-inkDim">
          <Link href="/" className="hover:text-ink">返回官网</Link>
        </p>
      </div>
    </main>
  );
}
