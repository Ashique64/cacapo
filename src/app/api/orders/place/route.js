import { NextResponse } from "next/server";
import { getCouponUsageStats, getServiceSupabase } from "@/lib/couponUsage";
import { sendNotificationEmail } from "@/lib/email";
import { sendPurchaseEvent } from "@/lib/metaCAPI";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/orders/place
 * Server-side order creation for Guest Checkout (and authenticated fallback).
 * Uses service role key so guests can place orders without being blocked by RLS.
 */
export async function POST(request) {
  try {
    const body = await request.json();
    const {
      user_id = null,
      address_id = null,
      shipping_address,
      order_number,
      subtotal,
      discount = 0,
      shipping_charge = 0,
      tax = 0,
      total_amount,
      payment_method = "cod",
      applied_coupon_id = null,
      applied_coupon_code = null,
      items = [],
    } = body;

    if (!shipping_address || !order_number || !items.length) {
      return NextResponse.json(
        { error: "Missing required order details" },
        { status: 400 }
      );
    }

    const supabase = getServiceSupabase();

    // 1. Re-validate coupon if one was applied
    if (applied_coupon_id && applied_coupon_code) {
      const { data: coupon } = await supabase
        .from("coupons")
        .select("*")
        .eq("id", applied_coupon_id)
        .eq("is_active", true)
        .maybeSingle();

      if (!coupon) {
        return NextResponse.json({ error: "Applied coupon is no longer active" }, { status: 400 });
      }
      if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) {
        return NextResponse.json({ error: "Applied coupon has expired" }, { status: 400 });
      }
      if (coupon.usage_limit && coupon.usage_limit > 0) {
        const statsMap = await getCouponUsageStats(supabase, coupon.id);
        const activeUsed = statsMap[coupon.id]?.active_used || 0;
        if (activeUsed >= coupon.usage_limit) {
          return NextResponse.json(
            { error: "Applied coupon has reached its usage limit" },
            { status: 400 }
          );
        }
      }
    }

    // 2. Insert Order
    const isCod = payment_method === "cod";
    const { data: dbOrder, error: orderErr } = await supabase
      .from("orders")
      .insert({
        user_id: user_id || null,
        address_id: address_id || null,
        shipping_address,
        order_number,
        subtotal,
        discount,
        shipping_charge,
        tax,
        total_amount,
        payment_status: "unpaid",
        order_status: isCod ? "processing" : "pending",
        payment_method: payment_method === "razorpay" ? "upi" : payment_method,
        applied_coupon_id: applied_coupon_id || null,
      })
      .select()
      .single();

    if (orderErr) throw orderErr;

    // 3. Insert Order Items
    const itemsToInsert = items.map((item) => ({
      order_id: dbOrder.id,
      product_id: item.product_id,
      variant_id: item.variant_id && UUID_REGEX.test(item.variant_id) ? item.variant_id : null,
      quantity: item.quantity || 1,
      price: item.unit_price || 0,
    }));

    const { error: itemsErr } = await supabase.from("order_items").insert(itemsToInsert);
    if (itemsErr) throw itemsErr;

    // 4. Deduct stock
    for (const item of items) {
      const qty = item.quantity || 1;
      const variantId = item.variant_id && UUID_REGEX.test(item.variant_id) ? item.variant_id : null;
      const productId = item.product_id && UUID_REGEX.test(item.product_id) ? item.product_id : null;

      await supabase.rpc("deduct_stock", {
        p_variant_id: variantId,
        p_product_id: variantId ? null : productId,
        p_quantity: qty,
      });
    }

    // 5. If COD, insert pending payment record, send confirmation email, and fire CAPI
    if (isCod) {
      const { error: payErr } = await supabase.from("payments").insert({
        order_id: dbOrder.id,
        payment_gateway: "cod",
        transaction_id: null,
        amount: total_amount,
        status: "pending",
      });
      if (payErr) throw payErr;

      if (shipping_address?.email) {
        sendNotificationEmail({
          type: "order_confirmation",
          to: shipping_address.email,
          data: {
            orderNumber: order_number,
            customerName: shipping_address.full_name,
            items: items.map((i) => ({
              name: i.name || "Fashion Item",
              quantity: i.quantity || 1,
              price: i.unit_price || 0,
              unit_price: i.unit_price || 0,
              size: i.size || "",
              color: i.color || "",
            })),
            totals: {
              subtotal,
              discount,
              shipping: shipping_charge,
              tax,
              total: total_amount,
            },
            inPaise: true,
            paymentMethod: "Cash on Delivery (COD)",
            shippingAddress: shipping_address,
          },
        }).catch((e) => console.warn("[orders/place] Email error:", e.message));
      }

      const nameParts = (shipping_address?.full_name || "").trim().split(" ");
      sendPurchaseEvent({
        orderNumber: order_number,
        totalAmount: total_amount,
        currency: "INR",
        items: items.map((i) => ({
          product_id: i.product_id,
          quantity: i.quantity || 1,
          price: i.unit_price || 0,
        })),
        userInfo: {
          email: shipping_address?.email || "",
          phone: shipping_address?.phone || "",
          first_name: nameParts[0] || "",
          last_name: nameParts.slice(1).join(" ") || "",
          city: shipping_address?.city || "",
          state: shipping_address?.state || "",
          zip: shipping_address?.pincode || "",
          country: "in",
        },
      }).catch((e) => console.warn("[orders/place] CAPI error:", e.message));
    }

    return NextResponse.json({ success: true, orderId: dbOrder.id });
  } catch (err) {
    console.error("[/api/orders/place] Error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to place order" },
      { status: 500 }
    );
  }
}
