import { createClient } from "@supabase/supabase-js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const PLACED_STATUSES = new Set([
  "processing",
  "shipped",
  "delivered",
  "return_requested",
  "returned",
  "exchange_requested",
  "exchanged",
]);
const REVERTED_STATUSES = new Set(["cancelled", "returned"]);

export function getServiceSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

/**
 * Computes live coupon usage counts from the orders table.
 * - confirmed_used: successfully placed orders older than 7 days and not cancelled/returned/return_requested
 * - pending_window_used: successfully placed orders within 7 days (or return_requested) and not cancelled/returned
 * - active_used: confirmed_used + pending_window_used (counts toward usage_limit)
 * - reverted_count: orders with this coupon that were cancelled or returned (excluded from usage_limit)
 */
export async function getCouponUsageStats(supabase, couponId = null) {
  let query = supabase
    .from("orders")
    .select("applied_coupon_id, order_status, payment_method, payment_status, created_at");

  if (couponId) {
    query = query.eq("applied_coupon_id", couponId);
  } else {
    query = query.not("applied_coupon_id", "is", null);
  }

  const { data: orders, error } = await query;
  if (error) throw error;

  const now = Date.now();
  const stats = {};

  for (const order of orders || []) {
    const cId = order.applied_coupon_id;
    if (!cId) continue;

    if (!stats[cId]) {
      stats[cId] = {
        confirmed_used: 0,
        pending_window_used: 0,
        active_used: 0,
        reverted_count: 0,
      };
    }

    const status = (order.order_status || "").toLowerCase();
    const isPlaced =
      order.payment_method === "cod" ||
      order.payment_status === "paid" ||
      PLACED_STATUSES.has(status);

    if (!isPlaced) {
      // Abandoned unpaid online checkout — do not count
      continue;
    }

    if (REVERTED_STATUSES.has(status)) {
      stats[cId].reverted_count += 1;
      continue;
    }

    const createdMs = new Date(order.created_at).getTime();
    const ageMs = now - createdMs;

    stats[cId].active_used += 1;

    if (ageMs >= SEVEN_DAYS_MS && status !== "return_requested") {
      stats[cId].confirmed_used += 1;
    } else {
      stats[cId].pending_window_used += 1;
    }
  }

  return stats;
}
