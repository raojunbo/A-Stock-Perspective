import { redirect } from "next/navigation";
import { WorkbenchShell } from "@/components/workbench/WorkbenchShell";
import { isDevAuthBypassEnabled, isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function WorkbenchLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  if (isDevAuthBypassEnabled()) {
    return (
      <WorkbenchShell userEmail="本地开发" isDevBypass>
        {children}
      </WorkbenchShell>
    );
  }

  if (!isSupabaseConfigured()) {
    throw new Error("缺少 Supabase 环境变量，无法访问工作台。");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/workbench");
  }

  return (
    <WorkbenchShell userEmail={user.email ?? "Supabase 用户"}>
      {children}
    </WorkbenchShell>
  );
}
