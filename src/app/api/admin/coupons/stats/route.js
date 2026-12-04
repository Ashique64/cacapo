import { NextResponse } from "next/server";
import { getCouponUsageStats, getServiceSupabase } from "@/lib/couponUsage";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/coupons/stats
 * Returns live per-coupon usage counts (confirmed >7d, 7d-window, active, reverted).
 */
export async function GET() {
  try {
    const supabase = getServiceSupabase();
    const stats = await getCouponUsageStats(supabase);
    return NextResponse.json({ stats });
  } catch (err) {
    console.error("[/api/admin/coupons/stats] Error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to fetch coupon usage stats" },
      { status: 500 }
    );
  }
}
