import { NextResponse } from "next/server";
import { getCouponUsageStats, getServiceSupabase } from "@/lib/couponUsage";

/**
 * POST /api/coupons/validate
 * Validates coupon existence, active status, expiry, minimum spend, and live usage_limit
 * (excluding cancelled and returned orders).
 */
export async function POST(request) {
  try {
    const { code, subtotal = 0 } = await request.json();

    const normalizedCode = (code || "").toUpperCase().trim();
    if (!normalizedCode) {
      return NextResponse.json({ valid: false, error: "Coupon code is required" }, { status: 400 });
    }

    const supabase = getServiceSupabase();

    const { data: coupon, error } = await supabase
      .from("coupons")
      .select("*")
      .eq("code", normalizedCode)
      .eq("is_active", true)
      .maybeSingle();

    if (error) throw error;

    if (!coupon) {
      return NextResponse.json({ valid: false, error: "Invalid or expired coupon code" });
    }

    if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
      return NextResponse.json({ valid: false, error: "This coupon code has expired" });
    }

    if (coupon.minimum_amount && Number(subtotal) < coupon.minimum_amount) {
      const minRupees = Math.round(coupon.minimum_amount / 100).toLocaleString("en-IN");
      return NextResponse.json({
        valid: false,
        error: `This coupon requires a minimum subtotal of ₹${minRupees}`,
      });
    }

    if (coupon.usage_limit && coupon.usage_limit > 0) {
      const statsMap = await getCouponUsageStats(supabase, coupon.id);
      const activeUsed = statsMap[coupon.id]?.active_used || 0;

      if (activeUsed >= coupon.usage_limit) {
        return NextResponse.json({
          valid: false,
          error: "This coupon has reached its usage limit",
        });
      }
    }

    return NextResponse.json({ valid: true, coupon });
  } catch (err) {
    console.error("[/api/coupons/validate] Error:", err);
    return NextResponse.json(
      { valid: false, error: "Could not validate coupon. Please try again." },
      { status: 500 }
    );
  }
}
