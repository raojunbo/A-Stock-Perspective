import { NextResponse } from "next/server";
import { refreshLiveSnapshot } from "@/lib/fuyao/market-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// 自托管无限制；Vercel 上按套餐可再调高（Pro / Fluid 最高 800s）
export const maxDuration = 60;

/**
 * 盘后作业（定时触发，Vercel Cron 15:01）：增量抓取最近收盘日涨停池与数据库中缺失的当日行情，
 * 重算概念融合，并把板块实例 / 跟踪成员 / 每日行情写回 Supabase。
 * - 页面请求只读 Supabase 三表并现算快照，不触发任何同花顺抓取
 * - 调度方：Vercel Cron（vercel.json crons，UTC 07:01 = 北京时间 15:01 周一至周五，设置项目环境变量 CRON_SECRET 后自动携带
 *   Authorization: Bearer <CRON_SECRET>）或任意外部 cron / GitHub Actions。
 * - 未配置 CRON_SECRET 或不匹配一律 401。
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  try {
    const snapshot = await refreshLiveSnapshot();
    const rows = Object.values(snapshot.limitUpByDay).reduce(
      (sum, items) => sum + items.length,
      0
    );
    return NextResponse.json({
      ok: true,
      asOf: snapshot.days[snapshot.days.length - 1]?.date ?? null,
      boards: snapshot.boardOrder?.length ?? 0,
      rows,
      elapsedMs: Date.now() - startedAt,
    });
  } catch (error) {
    console.error("[cron/daily] 盘后作业失败：", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
