"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { 
  User, 
  MapPin, 
  CreditCard, 
  CheckCircle2, 
  Copy, 
  Check, 
  ShoppingBag, 
  Info, 
  Lock, 
  ChevronRight, 
  ChevronDown,
  Plus,
  Loader2, 
  ArrowRight,
  ShieldCheck,
  CheckCircle
} from "lucide-react";
import Link from "next/link";
import { useCartStore } from "@/store/useCartStore";
import { useAuthStore } from "@/store/useAuthStore";
import { trackInitiateCheckout, trackPurchase, setAdvancedMatching } from "@/lib/metaPixel";
import { getUTMAttribution } from "@/lib/utmCapture";
import { supabase } from "@/lib/supabase";
import Navbar from "@/components/layout/Header/Navbar";
import Footer from "@/components/layout/Footer/Footer";
import SmoothScroll from "@/components/providers/SmoothScroll";

const FALLBACK_COUPONS = {
  WELCOME10: { code: "WELCOME10", discount_type: "percentage", discount_value: 10, minimum_amount: 0 },
  CACAPO20: { code: "CACAPO20", discount_type: "percentage", discount_value: 20, minimum_amount: 500000 }, // min ₹5,000 (in cents)
  STYLE15: { code: "STYLE15", discount_type: "percentage", discount_value: 15, minimum_amount: 250000 }  // min ₹2,500 (in cents)
};



export default function CheckoutPage() {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [step, setStep] = useState(0); // 0: SHIPPING, 1: PAYMENT, 2: CONFIRMED
  const [policyAccepted, setPolicyAccepted] = useState(false);
  
  // Zustand State
  const cartItems = useCartStore((state) => state.items);
  const clearCart = useCartStore((state) => state.clearCart);
  const user = useAuthStore((state) => state.user);
  const authLoading = useAuthStore((state) => state.loading);
  const signInWithGoogle = useAuthStore((state) => state.signInWithGoogle);
  const [guestGoogleLoading, setGuestGoogleLoading] = useState(false);

  // Track Meta Pixel InitiateCheckout
  useEffect(() => {
    if (mounted && cartItems && cartItems.length > 0) {
      try {
        trackInitiateCheckout({
          items: cartItems.map((i) => ({
            id: i.product_id,
            name: i.product?.name || i.name,
            quantity: i.quantity || 1,
          })),
          total: totalAmount / 100,
          currency: "INR",
        });
      } catch (_) {}
    }
  }, [mounted, cartItems?.length]);
  
  // Addresses State
  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [isAddressDropdownOpen, setIsAddressDropdownOpen] = useState(false);
  const addressDropdownRef = useRef(null);
  
  // Shipping Form State
  const [shippingDetails, setShippingDetails] = useState({
    fullName: "",
    email: "",
    phone: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    pincode: "",
    country: "India",
    isDefault: false
  });
  const [saveAddressToProfile, setSaveAddressToProfile] = useState(true);
  const [formErrors, setFormErrors] = useState({});

  // Coupon State
  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponError, setCouponError] = useState(null);
  const [couponLoading, setCouponLoading] = useState(false);

  // Payment State
  const [paymentMethod, setPaymentMethod] = useState("cod"); // Online payment temporarily disabled (Available Soon); defaulted to COD
  const [utrCode, setUtrCode] = useState("");
  const [utrError, setUtrError] = useState("");
  const [copiedUpi, setCopiedUpi] = useState(false);

  // Checkout Processing
  const [orderLoading, setOrderLoading] = useState(false);
  const [placedOrder, setPlacedOrder] = useState(null);
  const [checkoutError, setCheckoutError] = useState(null);

  // Store Settings state
  const [storeSettings, setStoreSettings] = useState({
    upi_id: "pay@cacapoclothing",
    gst_number: "",
    upi_qr_url: "",
    support_phone: "+91 62386 76820"
  });

  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 0);

    // Dynamically load Razorpay checkout script
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    document.body.appendChild(script);

    return () => {
      clearTimeout(timer);
      document.body.removeChild(script);
    };
  }, []);

  // Fetch settings dynamically from database
  useEffect(() => {
    if (mounted) {
      const fetchStoreSettings = async () => {
        try {
          const { data, error } = await supabase
            .from("store_settings")
            .select("*");
          if (error) throw error;
          if (data) {
            const settingsMap = {};
            data.forEach((item) => {
              settingsMap[item.key] = item.value;
            });
            setStoreSettings((prev) => ({
              ...prev,
              ...settingsMap
            }));
          }
        } catch (err) {
          console.error("Failed to fetch store settings in checkout:", err);
        }
      };
      fetchStoreSettings();
    }
  }, [mounted]);

  function populateFormFromAddress(addr) {
    setShippingDetails({
      fullName: addr.full_name || "",
      email: addr.email || user?.email || "",
      phone: addr.phone || "",
      addressLine1: addr.address_line1 || "",
      addressLine2: addr.address_line2 || "",
      city: addr.city || "",
      state: addr.state || "",
      pincode: addr.pincode || "",
      country: addr.country || "India",
      isDefault: addr.is_default || false
    });
  }

  async function fetchUserAddresses() {
    setAddressesLoading(true);
    try {
      const { data, error } = await supabase
        .from("addresses")
        .select("*")
        .eq("user_id", user.id)
        .order("is_default", { ascending: false });

      if (error) throw error;
      
      setAddresses(data || []);
      if (data && data.length > 0) {
        const defaultAddr = data.find(a => a.is_default) || data[0];
        setSelectedAddressId(defaultAddr.id);
        populateFormFromAddress(defaultAddr);
      }
    } catch (err) {
      console.warn("Could not retrieve addresses from Supabase:", err);
    } finally {
      setAddressesLoading(false);
    }
  }

  // Fetch addresses when mounted & logged in, or prefill email/name from user
  useEffect(() => {
    if (mounted && user) {
      const timer = setTimeout(() => {
        setShippingDetails((prev) => ({
          ...prev,
          email: prev.email || user.email || "",
          fullName: prev.fullName || user.user_metadata?.full_name || "",
        }));
        fetchUserAddresses();
      }, 0);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, user]);

  // Click-outside listener for custom address dropdown
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (addressDropdownRef.current && !addressDropdownRef.current.contains(e.target)) {
        setIsAddressDropdownOpen(false);
      }
    };
    if (isAddressDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isAddressDropdownOpen]);

  const handleSelectAddressId = (id) => {
    setSelectedAddressId(id);
    if (id === "new") {
      setShippingDetails({
        fullName: user?.user_metadata?.full_name || "",
        email: user?.email || "",
        phone: "",
        addressLine1: "",
        addressLine2: "",
        city: "",
        state: "",
        pincode: "",
        country: "India",
        isDefault: false
      });
    } else {
      const found = addresses.find(a => a.id === id);
      if (found) populateFormFromAddress(found);
    }
  };

  const handleSelectSavedAddress = (e) => {
    const id = e?.target ? e.target.value : e;
    handleSelectAddressId(id);
  };

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setShippingDetails(prev => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value
    }));
    if (formErrors[name]) {
      setFormErrors(prev => ({ ...prev, [name]: null }));
    }
  };

  // Calculations
  const subtotal = cartItems.reduce((sum, item) => {
    const price = item.variant?.sale_price || item.variant?.price || item.product?.sale_price || item.product?.price || 0;
    return sum + (price * item.quantity);
  }, 0);

  // Free shipping over ₹3,000 (300000 paise), otherwise ₹50 (5000 paise)
  const shippingCharge = subtotal >= 300000 ? 0 : 5000;

  // Coupon calculations
  let discount = 0;
  if (appliedCoupon) {
    if (appliedCoupon.discount_type === "percentage") {
      discount = Math.round((subtotal * appliedCoupon.discount_value) / 100);
      if (appliedCoupon.max_discount && discount > appliedCoupon.max_discount) {
        discount = appliedCoupon.max_discount;
      }
    } else if (appliedCoupon.discount_type === "fixed_amount") {
      discount = appliedCoupon.discount_value;
    }
  }

  // =========================================================================
  // GST SCHEME SELECTION:
  // Year 1: Composition Scheme (1% Flat GST on all items)
  // Year 2: Normal GST Scheme (5% below ₹2,499 / 18% above ₹2,499)
  // To switch back to Normal GST in Year 2, simply change this flag to false.
  // =========================================================================
  const USE_COMPOSITION_GST = true;

  let totalPreDiscountTax = 0;
  cartItems.forEach(item => {
    const unitPrice = item.variant?.sale_price || item.variant?.price || item.product?.sale_price || item.product?.price || 0;
    
    // Default: 1% Composition Scheme
    let rate = 1;
    if (!USE_COMPOSITION_GST) {
      // [YEAR 2: NORMAL GST SCHEME (5% / 18%)]
      rate = unitPrice > 249900 ? 18 : 5;
    }

    const unitTax = Math.round(unitPrice * (rate / 100));
    totalPreDiscountTax += unitTax * item.quantity;
  });

  // GST (Tax) - Inclusive in Subtotal (reduced proportionally by coupon discount)
  const taxableAmount = Math.max(0, subtotal - discount);
  const tax = subtotal > 0
    ? Math.round(totalPreDiscountTax * (taxableAmount / subtotal))
    : 0;

  const totalAmount = taxableAmount + shippingCharge;

  const formatPrice = (cents) => {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0
    }).format(cents / 100);
  };

  const validateShippingForm = () => {
    const errors = {};
    if (!shippingDetails.fullName.trim()) errors.fullName = "Full name is required";
    const activeEmail = (shippingDetails.email || user?.email || "").trim();
    if (!activeEmail) {
      errors.email = "Email address is required for order updates";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(activeEmail)) {
      errors.email = "Enter a valid email address";
    }
    if (!shippingDetails.phone.trim()) {
      errors.phone = "Phone number is required";
    } else if (!/^\+?[0-9\s-]{10,14}$/.test(shippingDetails.phone.trim())) {
      errors.phone = "Enter a valid phone number";
    }
    if (!shippingDetails.addressLine1.trim()) errors.addressLine1 = "Address is required";
    if (!shippingDetails.city.trim()) errors.city = "City is required";
    if (!shippingDetails.state.trim()) errors.state = "State is required";
    if (!shippingDetails.pincode.trim()) {
      errors.pincode = "Pincode is required";
    } else if (!/^[0-9]{6}$/.test(shippingDetails.pincode.trim())) {
      errors.pincode = "Enter a valid 6-digit pincode";
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // Determine if shipping form is ready to proceed
  const isShippingFormValid = useMemo(() => {
    if (!policyAccepted) return false;
    if (selectedAddressId && selectedAddressId !== "new") return true;
    return Boolean(
      shippingDetails.fullName.trim() &&
      (shippingDetails.email.trim() || user?.email) &&
      shippingDetails.phone.trim() &&
      shippingDetails.addressLine1.trim() &&
      shippingDetails.city.trim() &&
      shippingDetails.state.trim() &&
      shippingDetails.pincode.trim()
    );
  }, [policyAccepted, selectedAddressId, shippingDetails, user?.email]);

  const applyFallbackCoupon = (code) => {
    const fallback = FALLBACK_COUPONS[code];
    if (fallback) {
      if (subtotal < fallback.minimum_amount) {
        setCouponError(`This coupon requires a minimum subtotal of ${formatPrice(fallback.minimum_amount)}`);
        setAppliedCoupon(null);
      } else {
        setAppliedCoupon(fallback);
        setCouponError(null);
      }
      return true;
    }
    return false;
  };

  const handleApplyCoupon = async (e) => {
    e.preventDefault();
    if (!couponCode.trim()) return;

    const normalizedCode = couponCode.toUpperCase().trim();
    setCouponLoading(true);
    setCouponError(null);

    try {
      const res = await fetch("/api/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: normalizedCode, subtotal }),
      });

      const result = await res.json();

      if (res.ok && result.valid && result.coupon) {
        setAppliedCoupon(result.coupon);
        setCouponError(null);
      } else if (res.ok && result.error === "Invalid or expired coupon code" && applyFallbackCoupon(normalizedCode)) {
        // Fallback code matched
      } else if (!res.ok && applyFallbackCoupon(normalizedCode)) {
        // Server error fallback
      } else {
        setCouponError(result.error || "Invalid or expired coupon code");
        setAppliedCoupon(null);
      }
    } catch (err) {
      console.warn("Coupon validation failed, attempting local fallback:", err);
      if (!applyFallbackCoupon(normalizedCode)) {
        setCouponError("Invalid or expired coupon code");
        setAppliedCoupon(null);
      }
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponCode("");
    setCouponError(null);
  };

  const handleCopyUpi = () => {
    navigator.clipboard.writeText(storeSettings.upi_id || "pay@cacapo");
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleShippingSubmit = (e) => {
    e.preventDefault();
    if (validateShippingForm()) {
      const activeAddr = selectedAddressId && selectedAddressId !== "new"
        ? addresses.find(a => a.id === selectedAddressId)
        : shippingDetails;
      if (activeAddr) {
        setAdvancedMatching({
          email: activeAddr.email || user?.email,
          phone: activeAddr.phone,
          fullName: activeAddr.fullName || activeAddr.full_name,
          city: activeAddr.city,
          state: activeAddr.state,
          pincode: activeAddr.pincode,
        });
      }
      setStep(1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePlaceOrder = async () => {
    setOrderLoading(true);
    setCheckoutError(null);

    const orderNumber = `CCP-${Math.floor(100000 + Math.random() * 900000)}`;
    const addressData = selectedAddressId && selectedAddressId !== "new"
      ? addresses.find(a => a.id === selectedAddressId)
      : shippingDetails;

    const utmAttribution = getUTMAttribution();

    const finalAddressJson = {
      full_name: addressData.fullName || addressData.full_name,
      email: (addressData.email || shippingDetails.email || user?.email || "").trim(),
      phone: addressData.phone,
      address_line1: addressData.addressLine1 || addressData.address_line1,
      address_line2: addressData.addressLine2 || addressData.address_line2 || "",
      city: addressData.city,
      state: addressData.state,
      country: addressData.country || "India",
      pincode: addressData.pincode || addressData.pincode,
      attribution: Object.keys(utmAttribution).length > 0 ? utmAttribution : null
    };

    // Update Meta Advanced Matching with customer info
    setAdvancedMatching(finalAddressJson);

    let generatedOrderId = null;

    try {
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const hasMockItems = cartItems.some(item => !uuidRegex.test(item.product_id));

      if (hasMockItems) {
        // Simulate order placement for demo/mock products
        generatedOrderId = crypto.randomUUID();
        setPlacedOrder({
          orderId: generatedOrderId,
          orderNumber: orderNumber,
          totals: { subtotal, discount, shipping: shippingCharge, tax, total: totalAmount },
          paymentMethod,
          utr: "pay_mock_" + Math.floor(Math.random() * 1000000),
          shippingAddress: finalAddressJson,
          items: [...cartItems]
        });
        await clearCart(user?.id);
        setStep(2);
        window.scrollTo({ top: 0, behavior: "smooth" });
        setOrderLoading(false);
        return;
      }

      // 1. Save Address to profile if user selected so and address is new
      let addressId = selectedAddressId && selectedAddressId !== "new" ? selectedAddressId : null;
      if (user && saveAddressToProfile && (!selectedAddressId || selectedAddressId === "new")) {
        const isFirstAddress = addresses.length === 0;
        const { data: savedAddr, error: addrErr } = await supabase
          .from("addresses")
          .insert({
            user_id: user.id,
            full_name: shippingDetails.fullName,
            phone: shippingDetails.phone,
            address_line1: shippingDetails.addressLine1,
            address_line2: shippingDetails.addressLine2 || null,
            city: shippingDetails.city,
            state: shippingDetails.state,
            country: shippingDetails.country,
            pincode: shippingDetails.pincode,
            is_default: isFirstAddress ? true : shippingDetails.isDefault
          })
          .select()
          .single();

        if (!addrErr && savedAddr) {
          addressId = savedAddr.id;
        }
      }

      // 2. Insert Order
      if (user) {
        // Re-validate DB coupon usage limit & expiry right before order insertion
        if (appliedCoupon?.id) {
          const valRes = await fetch("/api/coupons/validate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: appliedCoupon.code, subtotal }),
          });
          if (valRes.ok) {
            const valData = await valRes.json();
            if (!valData.valid) {
              setAppliedCoupon(null);
              setCouponError(valData.error || "Coupon is no longer valid");
              throw new Error(valData.error || "Coupon is no longer valid. Please review your order total.");
            }
          }
        }

        const { data: dbOrder, error: orderErr } = await supabase
          .from("orders")
          .insert({
            user_id: user.id,
            address_id: addressId,
            shipping_address: finalAddressJson,
            order_number: orderNumber,
            subtotal: subtotal,
            discount: discount,
            shipping_charge: shippingCharge,
            tax: tax,
            total_amount: totalAmount,
            payment_status: "unpaid",
            order_status: "pending",
            payment_method: paymentMethod === "razorpay" ? "upi" : paymentMethod,
            applied_coupon_id: appliedCoupon?.id || null
          })
          .select()
          .single();

        if (orderErr) throw orderErr;
        generatedOrderId = dbOrder.id;

        // 3. Insert Order Items
        const itemsToInsert = cartItems.map(item => ({
          order_id: generatedOrderId,
          product_id: item.product_id,
          variant_id: item.variant_id && uuidRegex.test(item.variant_id) ? item.variant_id : null,
          quantity: item.quantity,
          price: item.variant?.sale_price || item.variant?.price || item.product?.sale_price || item.product?.price || 0
        }));

        const { error: itemsErr } = await supabase
          .from("order_items")
          .insert(itemsToInsert);

        if (itemsErr) throw itemsErr;

        // 4. Deduct stock for each ordered item via SECURITY DEFINER function
        for (const item of cartItems) {
          const qty = item.quantity || 1;
          const variantId = item.variant_id && uuidRegex.test(item.variant_id) ? item.variant_id : null;
          const productId = item.product_id && uuidRegex.test(item.product_id) ? item.product_id : null;

          await supabase.rpc("deduct_stock", {
            p_variant_id: variantId,
            p_product_id: variantId ? null : productId,
            p_quantity: qty
          });
        }

        // 5. COD vs Razorpay flow logic
        if (paymentMethod === "cod") {
          const { error: payErr } = await supabase
            .from("payments")
            .insert({
              order_id: generatedOrderId,
              payment_gateway: "cod",
              transaction_id: null,
              amount: totalAmount,
              status: "pending"
            });

          if (payErr) throw payErr;

          // Update COD order status to processing directly
          await supabase
            .from("orders")
            .update({ order_status: "processing" })
            .eq("id", generatedOrderId);

          // Send Order Confirmation Email
          const recipientEmail = finalAddressJson?.email || user?.email;
          if (recipientEmail) {
            const emailItems = cartItems.map(i => {
              const unitPrice = i.variant?.sale_price || i.variant?.price || i.product?.sale_price || i.product?.price || i.price || 0;
              const size = i.variant?.size || i.selectedSize || i.size || "";
              const color = i.variant?.color || i.selectedColor || i.color || "";
              return {
                name: i.product?.name || i.name || "Fashion Item",
                quantity: i.quantity || 1,
                price: unitPrice,
                unit_price: unitPrice,
                size: size,
                color: color
              };
            });

            fetch("/api/email/send", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                type: "order_confirmation",
                to: recipientEmail,
                data: {
                  orderNumber: orderNumber,
                  customerName: finalAddressJson?.full_name,
                  items: emailItems,
                  totals: { subtotal, discount, shipping: shippingCharge, tax, total: totalAmount },
                  inPaise: true,
                  paymentMethod: "Cash on Delivery (COD)",
                  shippingAddress: finalAddressJson
                }
              })
            }).catch(e => console.warn("COD email confirmation error:", e));
          }

          setPlacedOrder({
            orderId: generatedOrderId,
            orderNumber: orderNumber,
            totals: { subtotal, discount, shipping: shippingCharge, tax, total: totalAmount },
            paymentMethod: "cod",
            utr: null,
            shippingAddress: finalAddressJson,
            items: [...cartItems]
          });

          // Track Meta Pixel Purchase event for COD (browser-side)
          try {
            trackPurchase({
              orderId: orderNumber,
              value: totalAmount / 100,
              currency: "INR",
              items: cartItems.map((i) => ({
                id: i.product_id,
                name: i.product?.name || i.name,
                price: (i.variant?.sale_price || i.variant?.price || i.product?.sale_price || i.product?.price || i.price || 0) / 100,
                quantity: i.quantity || 1,
              })),
            });
          } catch (_) {}

          // Fire CAPI Purchase event server-side for COD (deduplicates with browser pixel via orderNumber)
          fetch("/api/meta/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              event_name: "Purchase",
              event_id: orderNumber,
              event_source_url: "https://cacapoclothing.com/checkout",
              user_data: {
                email: finalAddressJson?.email || user?.email || "",
                phone: finalAddressJson?.phone || "",
                first_name: (finalAddressJson?.full_name || "").split(" ")[0] || "",
                last_name: (finalAddressJson?.full_name || "").split(" ").slice(1).join(" ") || "",
                city: finalAddressJson?.city || "",
                state: finalAddressJson?.state || "",
                zip: finalAddressJson?.pincode || "",
                country: "in",
              },
              custom_data: {
                value: totalAmount / 100,
                currency: "INR",
                order_id: orderNumber,
                num_items: cartItems.reduce((s, i) => s + (i.quantity || 1), 0),
                content_type: "product",
                content_ids: cartItems.map((i) => String(i.product_id)).filter(Boolean),
              },
            }),
          }).catch((e) => console.warn("[CAPI COD] Error:", e));

          await clearCart(user?.id);
          setStep(2);
          window.scrollTo({ top: 0, behavior: "smooth" });
          setOrderLoading(false);

        } else {
          // Call API to create order
          const orderCreateRes = await fetch("/api/payments/razorpay/create-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ amount: totalAmount, orderNumber })
          });

          if (!orderCreateRes.ok) {
            const errJson = await orderCreateRes.json().catch(() => ({}));
            throw new Error(errJson.error || "Failed to initiate Razorpay order.");
          }

          const rzpOrderData = await orderCreateRes.json();

          // Insert pending payment record
          const { error: payErr } = await supabase
            .from("payments")
            .insert({
              order_id: generatedOrderId,
              payment_gateway: rzpOrderData.mock ? "razorpay_mock" : "razorpay",
              transaction_id: rzpOrderData.id,
              amount: totalAmount,
              status: "pending"
            });

          if (payErr) throw payErr;



          if (typeof window.Razorpay === "undefined") {
            throw new Error("Razorpay SDK failed to load. Please refresh the page.");
          }

          const rzpOptions = {
            key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
            amount: rzpOrderData.amount,
            currency: rzpOrderData.currency,
            name: "CACAPO",
            description: `Order #${orderNumber}`,
            order_id: rzpOrderData.id,
            handler: async function (response) {
              setOrderLoading(true);
              try {
                const verifyRes = await fetch("/api/payments/razorpay/verify-payment", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    razorpay_order_id: response.razorpay_order_id,
                    razorpay_payment_id: response.razorpay_payment_id,
                    razorpay_signature: response.razorpay_signature,
                    order_id: generatedOrderId
                  })
                });

                if (!verifyRes.ok) {
                  const verifyErr = await verifyRes.json().catch(() => ({}));
                  throw new Error(verifyErr.error || "Payment verification failed.");
                }

                setPlacedOrder({
                  orderId: generatedOrderId,
                  orderNumber: orderNumber,
                  totals: { subtotal, discount, shipping: shippingCharge, tax, total: totalAmount },
                  paymentMethod: "razorpay",
                  utr: response.razorpay_payment_id,
                  shippingAddress: finalAddressJson,
                  items: [...cartItems]
                });

                // Track Meta Pixel Purchase event for Prepaid
                try {
                  trackPurchase({
                    orderId: orderNumber,
                    value: totalAmount / 100,
                    currency: "INR",
                    items: cartItems.map((i) => ({
                      id: i.product_id,
                      name: i.product?.name || i.name,
                      price: (i.variant?.sale_price || i.variant?.price || i.product?.sale_price || i.product?.price || i.price || 0) / 100,
                      quantity: i.quantity || 1,
                    })),
                  });
                } catch (_) {}

                await clearCart(user?.id);
                setStep(2);
                window.scrollTo({ top: 0, behavior: "smooth" });
              } catch (err) {
                setCheckoutError(err.message || "Payment verification failed. Please contact support.");
              } finally {
                setOrderLoading(false);
              }
            },
            modal: {
              ondismiss: function () {
                setOrderLoading(false);
              }
            },
            prefill: {
              name: finalAddressJson.full_name,
              contact: finalAddressJson.phone,
              email: user?.email || ""
            },
            theme: {
              color: "#000000"
            }
          };

          const rzp = new window.Razorpay(rzpOptions);
          rzp.open();
        }
      } else {
        // Guest Checkout — place order securely via server-side API
        const placeRes = await fetch("/api/orders/place", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: null,
            address_id: null,
            shipping_address: finalAddressJson,
            order_number: orderNumber,
            subtotal,
            discount,
            shipping_charge: shippingCharge,
            tax,
            total_amount: totalAmount,
            payment_method: paymentMethod,
            applied_coupon_id: appliedCoupon?.id || null,
            applied_coupon_code: appliedCoupon?.code || null,
            items: cartItems.map((i) => ({
              product_id: i.product_id,
              variant_id: i.variant_id || null,
              quantity: i.quantity || 1,
              unit_price: i.variant?.sale_price || i.variant?.price || i.product?.sale_price || i.product?.price || i.price || 0,
              name: i.product?.name || i.name || "Fashion Item",
              size: i.variant?.size || i.selectedSize || i.size || "",
              color: i.variant?.color || i.selectedColor || i.color || "",
            })),
          }),
        });

        const placeData = await placeRes.json().catch(() => ({}));
        if (!placeRes.ok || !placeData.success) {
          throw new Error(placeData.error || "Could not place guest order. Please try again.");
        }

        generatedOrderId = placeData.orderId;

        setPlacedOrder({
          orderId: generatedOrderId,
          orderNumber: orderNumber,
          totals: { subtotal, discount, shipping: shippingCharge, tax, total: totalAmount },
          paymentMethod: "cod",
          utr: null,
          shippingAddress: finalAddressJson,
          items: [...cartItems],
        });

        try {
          trackPurchase({
            orderId: orderNumber,
            value: totalAmount / 100,
            currency: "INR",
            items: cartItems.map((i) => ({
              id: i.product_id,
              name: i.product?.name || i.name,
              price: (i.variant?.sale_price || i.variant?.price || i.product?.sale_price || i.product?.price || i.price || 0) / 100,
              quantity: i.quantity || 1,
            })),
          });
        } catch (_) {}

        await clearCart(null);
        setStep(2);
        window.scrollTo({ top: 0, behavior: "smooth" });
        setOrderLoading(false);
      }
    } catch (err) {
      console.error("Payment flow failed:", err);
      setCheckoutError(err.message || "An unexpected error occurred. Please try again.");
      setOrderLoading(false);
    }
  };

  if (!mounted) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground font-sans">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    );
  }

  // Empty Cart State
  if (cartItems.length === 0 && step < 2) {
    return (
      <SmoothScroll>
        <Navbar />
        <div className="min-h-[75vh] bg-background flex flex-col items-center justify-center text-foreground px-6 font-sans">
          <div className="relative mb-6">
            <div className="absolute -inset-1 bg-accent/20 rounded-full blur-lg"></div>
            <ShoppingBag className="w-16 h-16 text-muted-text stroke-1 relative bg-white p-3 rounded-full border border-card-border" />
          </div>
          <h1 className="text-xl md:text-2xl font-bold tracking-[0.15em] uppercase mb-2">Checkout is Empty</h1>
          <p className="text-muted-text text-sm text-center max-w-md mb-8 tracking-wider">
            You must add items to your cart before proceeding to checkout.
          </p>
          <Link 
            href="/shop" 
            className="px-8 py-3 bg-foreground text-background border border-foreground text-xs font-bold tracking-widest uppercase hover:bg-transparent hover:text-foreground transition-all duration-300 rounded-none"
          >
            Explore Collection
          </Link>
        </div>
        <Footer />
      </SmoothScroll>
    );
  }

  // Require Authentication
  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground font-sans">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    );
  }

  if (!user && step < 2) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground font-sans">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    );
  }

  return (
    <SmoothScroll>
      <Navbar />

      <style>{`
        @keyframes scan {
          0%, 100% { top: 0%; opacity: 0.8; }
          50% { top: 100%; opacity: 0.8; }
        }
        .animate-scan {
          position: absolute;
          left: 0;
          right: 0;
          height: 2px;
          background-color: #FF4D4D;
          box-shadow: 0 0 10px #FF4D4D;
          animation: scan 3s ease-in-out infinite;
        }
        .custom-input {
          background-color: #ffffff;
          border: 1px solid var(--card-border);
          color: var(--foreground);
          padding: 0.75rem 1rem;
          width: 100%;
          outline: none;
          transition: all 0.3s ease;
          border-radius: 0px;
        }
        .custom-input:focus {
          border-color: #FF4D4D;
          box-shadow: 0 0 8px rgba(255, 77, 77, 0.15);
        }
      `}</style>

      <div className="min-h-screen bg-background text-foreground py-24 md:py-32 font-sans select-none">
        <div className="max-w-7xl mx-auto px-4 md:px-8">
          
          {step < 2 ? (
            <>
              {/* Stepper Indicator */}
              <div className="flex items-center justify-start gap-4 mb-12 border-b border-card-border pb-6">
                <span 
                  className={`text-xs tracking-[0.2em] font-bold ${
                    step >= 0 ? "text-foreground" : "text-muted-text"
                  } transition-colors`}
                >
                  01. SHIPPING
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-muted-text" />
                <span 
                  className={`text-xs tracking-[0.2em] font-bold ${
                    step >= 1 ? "text-foreground" : "text-muted-text"
                  } transition-colors`}
                >
                  02. PAYMENT
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
                
                {/* Left Form Panel */}
                <div className="lg:col-span-7">
                  
                  {step === 0 && (
                    <form onSubmit={handleShippingSubmit} className="space-y-8">
                      <div className="flex justify-between items-center">
                        <h2 className="text-lg font-bold tracking-widest uppercase">Shipping Address</h2>
                        <span className="text-xs text-muted-text flex items-center gap-1.5 font-medium">
                          <Lock className="w-3.5 h-3.5" /> SECURE CHECKOUT
                        </span>
                      </div>

                      {/* Optional Guest Express Sign-In Bar */}
                      {!user && (
                        <div className="p-4 border border-card-border bg-[#f9f8f6] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-bold uppercase tracking-wider text-foreground">
                              Checking out as Guest
                            </p>
                            <p className="text-[11px] text-muted-text">
                              No account needed — or sign in with 1 tap for saved addresses.
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                            <button
                              type="button"
                              disabled={guestGoogleLoading}
                              onClick={async () => {
                                setGuestGoogleLoading(true);
                                await signInWithGoogle();
                                setGuestGoogleLoading(false);
                              }}
                              className="flex-1 sm:flex-initial px-3.5 py-2 border border-card-border bg-white hover:bg-zinc-50 text-foreground text-[10px] font-bold tracking-widest uppercase flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {guestGoogleLoading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                              ) : (
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" aria-hidden="true">
                                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                                </svg>
                              )}
                              Google
                            </button>
                            <Link
                              href="/login?redirect=/checkout"
                              className="px-3.5 py-2 border border-card-border bg-white hover:border-foreground text-muted-text hover:text-foreground text-[10px] font-bold tracking-widest uppercase"
                            >
                              Sign In
                            </Link>
                          </div>
                        </div>
                      )}

                      {/* Custom Saved Addresses dropdown */}
                      {user && addresses.length > 0 && (() => {
                        const selectedAddress = addresses.find(a => a.id === selectedAddressId);
                        return (
                          <div className="p-5 border border-card-border bg-[#f9f8f6] space-y-3 relative z-30">
                            <div className="flex justify-between items-center">
                              <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                                Saved Addresses
                              </label>
                              {selectedAddress?.is_default && selectedAddressId !== "new" && (
                                <span className="text-[9px] font-mono tracking-widest font-semibold px-2 py-0.5 bg-accent/10 text-accent uppercase">
                                  Default Address
                                </span>
                              )}
                            </div>

                            {addressesLoading ? (
                              <div className="flex items-center gap-2 text-xs text-muted-text py-2">
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" /> Loading saved addresses...
                              </div>
                            ) : (
                              <div ref={addressDropdownRef} className="relative">
                                {/* Trigger Button */}
                                <button
                                  type="button"
                                  onClick={() => setIsAddressDropdownOpen(prev => !prev)}
                                  className={`w-full flex items-center justify-between px-4 py-3 bg-white border text-left text-xs tracking-wide transition-all cursor-pointer ${
                                    isAddressDropdownOpen
                                      ? "border-accent ring-1 ring-accent/40 shadow-xs"
                                      : "border-card-border hover:border-zinc-400"
                                  }`}
                                  aria-haspopup="listbox"
                                  aria-expanded={isAddressDropdownOpen}
                                >
                                  <div className="flex items-center gap-2.5 truncate mr-2">
                                    <MapPin className={`w-4 h-4 shrink-0 ${selectedAddressId === "new" ? "text-accent" : "text-muted-text"}`} />
                                    <span className="truncate text-foreground font-medium">
                                      {selectedAddressId === "new" ? (
                                        <span className="text-accent font-semibold tracking-wider">+ ADD NEW ADDRESS</span>
                                      ) : selectedAddress ? (
                                        <>
                                          <span className="font-semibold text-foreground">{selectedAddress.full_name}</span>
                                          <span className="text-muted-text mx-1.5">—</span>
                                          <span className="text-muted-text truncate">
                                            {selectedAddress.address_line1}, {selectedAddress.city}
                                          </span>
                                        </>
                                      ) : (
                                        "Select a saved address"
                                      )}
                                    </span>
                                  </div>

                                  <ChevronDown
                                    className={`w-4 h-4 text-muted-text shrink-0 transition-transform duration-300 ${
                                      isAddressDropdownOpen ? "rotate-180 text-accent" : ""
                                    }`}
                                  />
                                </button>

                                {/* Dropdown Menu Panel */}
                                {isAddressDropdownOpen && (
                                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-card-border shadow-xl z-50 max-h-72 overflow-y-auto no-scrollbar divide-y divide-card-border/60">
                                    {addresses.map((addr) => {
                                      const isSelected = selectedAddressId === addr.id;
                                      return (
                                        <button
                                          key={addr.id}
                                          type="button"
                                          onClick={() => {
                                            handleSelectAddressId(addr.id);
                                            setIsAddressDropdownOpen(false);
                                          }}
                                          className={`w-full px-4 py-3 flex items-start justify-between text-left transition-colors cursor-pointer group ${
                                            isSelected ? "bg-accent/5" : "hover:bg-zinc-50"
                                          }`}
                                        >
                                          <div className="space-y-1 pr-3">
                                            <div className="flex items-center gap-2">
                                              <span className={`text-xs font-bold tracking-wide uppercase ${isSelected ? "text-accent" : "text-foreground group-hover:text-accent"}`}>
                                                {addr.full_name}
                                              </span>
                                              {addr.is_default && (
                                                <span className="text-[8px] font-mono tracking-widest px-1.5 py-0.5 bg-zinc-100 text-zinc-600 font-semibold uppercase">
                                                  Default
                                                </span>
                                              )}
                                            </div>
                                            <p className="text-[11px] text-muted-text font-light leading-relaxed">
                                              {addr.address_line1}{addr.address_line2 ? `, ${addr.address_line2}` : ""}, {addr.city}, {addr.state} - {addr.pincode}
                                            </p>
                                            <p className="text-[10px] text-muted-text/80 font-mono">
                                              📞 {addr.phone}
                                            </p>
                                          </div>

                                          <div className="pt-0.5 shrink-0">
                                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center transition-all ${
                                              isSelected ? "border-accent bg-accent text-white" : "border-zinc-300 group-hover:border-zinc-400"
                                            }`}>
                                              {isSelected && <Check className="w-2.5 h-2.5 stroke-3" />}
                                            </div>
                                          </div>
                                        </button>
                                      );
                                    })}

                                    {/* Add New Address Option */}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        handleSelectAddressId("new");
                                        setIsAddressDropdownOpen(false);
                                      }}
                                      className={`w-full px-4 py-3 flex items-center justify-between text-left transition-colors cursor-pointer group bg-zinc-50/70 hover:bg-zinc-100 ${
                                        selectedAddressId === "new" ? "bg-accent/10 border-l-2 border-accent" : ""
                                      }`}
                                    >
                                      <div className="flex items-center gap-2">
                                        <Plus className="w-3.5 h-3.5 text-accent" />
                                        <span className="text-xs font-bold tracking-wider text-accent uppercase">
                                          Add New Address
                                        </span>
                                      </div>
                                      {selectedAddressId === "new" && (
                                        <Check className="w-3.5 h-3.5 text-accent" />
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Address Fields */}
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div className="space-y-2">
                            <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                              Full Name *
                            </label>
                            <input
                              type="text"
                              name="fullName"
                              value={shippingDetails.fullName}
                              onChange={handleInputChange}
                              disabled={selectedAddressId && selectedAddressId !== "new"}
                              className="custom-input text-sm tracking-wide"
                              placeholder="e.g. Jane Doe"
                            />
                            {formErrors.fullName && (
                              <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.fullName}</p>
                            )}
                          </div>
                          
                          <div className="space-y-2">
                            <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                              Contact Number *
                            </label>
                            <input
                              type="tel"
                              name="phone"
                              value={shippingDetails.phone}
                              onChange={handleInputChange}
                              disabled={selectedAddressId && selectedAddressId !== "new"}
                              className="custom-input text-sm tracking-wide"
                              placeholder="e.g. +91 62386 76820"
                            />
                            {formErrors.phone && (
                              <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.phone}</p>
                            )}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                            Email Address (For Order Tracking) *
                          </label>
                          <input
                            type="email"
                            name="email"
                            value={shippingDetails.email}
                            onChange={handleInputChange}
                            disabled={Boolean(user?.email) && selectedAddressId && selectedAddressId !== "new"}
                            className="custom-input text-sm tracking-wide"
                            placeholder="e.g. jane@gmail.com"
                          />
                          {formErrors.email && (
                            <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.email}</p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                            Address Line 1 *
                          </label>
                          <input
                            type="text"
                            name="addressLine1"
                            value={shippingDetails.addressLine1}
                            onChange={handleInputChange}
                            disabled={selectedAddressId && selectedAddressId !== "new"}
                            className="custom-input text-sm tracking-wide"
                            placeholder="Flat, House no., Building, Company, Apartment"
                          />
                          {formErrors.addressLine1 && (
                            <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.addressLine1}</p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                            Address Line 2 (Optional)
                          </label>
                          <input
                            type="text"
                            name="addressLine2"
                            value={shippingDetails.addressLine2}
                            onChange={handleInputChange}
                            disabled={selectedAddressId && selectedAddressId !== "new"}
                            className="custom-input text-sm tracking-wide"
                            placeholder="Area, Street, Sector, Village"
                          />
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                          <div className="space-y-2">
                            <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                              City *
                            </label>
                            <input
                              type="text"
                              name="city"
                              value={shippingDetails.city}
                              onChange={handleInputChange}
                              disabled={selectedAddressId && selectedAddressId !== "new"}
                              className="custom-input text-sm tracking-wide"
                              placeholder="e.g. Mumbai"
                            />
                            {formErrors.city && (
                              <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.city}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                              State *
                            </label>
                            <input
                              type="text"
                              name="state"
                              value={shippingDetails.state}
                              onChange={handleInputChange}
                              disabled={selectedAddressId && selectedAddressId !== "new"}
                              className="custom-input text-sm tracking-wide"
                              placeholder="e.g. Maharashtra"
                            />
                            {formErrors.state && (
                              <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.state}</p>
                            )}
                          </div>

                          <div className="space-y-2">
                            <label className="block text-xs font-bold uppercase tracking-widest text-muted-text">
                              ZIP / Pincode *
                            </label>
                            <input
                              type="text"
                              name="pincode"
                              value={shippingDetails.pincode}
                              onChange={handleInputChange}
                              disabled={selectedAddressId && selectedAddressId !== "new"}
                              className="custom-input text-sm tracking-wide"
                              placeholder="e.g. 400001"
                            />
                            {formErrors.pincode && (
                              <p className="text-accent text-[11px] tracking-wider font-medium">{formErrors.pincode}</p>
                            )}
                          </div>
                        </div>

                        {user && (!selectedAddressId || selectedAddressId === "new") && (
                          <div className="flex flex-col gap-3 pt-2">
                            <label className="flex items-center gap-3 text-xs tracking-wider cursor-pointer text-muted-text hover:text-foreground transition-colors">
                              <input
                                type="checkbox"
                                checked={saveAddressToProfile}
                                onChange={(e) => setSaveAddressToProfile(e.target.checked)}
                                className="accent-accent w-4 h-4 cursor-pointer"
                              />
                              Save address to profile for future checkout
                            </label>
                            {saveAddressToProfile && addresses.length > 0 && (
                              <label className="flex items-center gap-3 text-xs tracking-wider cursor-pointer text-muted-text hover:text-foreground transition-colors">
                                <input
                                  type="checkbox"
                                  name="isDefault"
                                  checked={shippingDetails.isDefault}
                                  onChange={handleInputChange}
                                  className="accent-accent w-4 h-4 cursor-pointer"
                                />
                                Set as default shipping address
                              </label>
                            )}
                          </div>
                        )}
                      </div>

                      {Object.values(formErrors).some(val => val) && (
                        <div className="text-center text-lg mt-6 animate-pulse select-none">
                          ⚠️
                        </div>
                      )}

                      {/* Return policy acknowledgment checkbox (Step 8.3) */}
                      <div className="flex flex-col gap-2 pt-4 border-t border-card-border">
                        <label className="flex items-start gap-3 text-[10px] tracking-wider cursor-pointer text-muted-text hover:text-foreground transition-colors select-none leading-relaxed">
                          <input
                            type="checkbox"
                            checked={policyAccepted}
                            onChange={(e) => setPolicyAccepted(e.target.checked)}
                            className="accent-accent w-4 h-4 cursor-pointer mt-0.5"
                          />
                          <span>
                            I have read and agree to the{" "}
                            <Link href="/return-policy" target="_blank" className="text-accent underline font-semibold">
                              Return & Replacement Policy
                            </Link>.
                            <span className="block text-[9px] text-muted-text mt-1 italic normal-case">
                              Understanding our policy ensures faster resolutions if anything goes wrong with your order.
                            </span>
                          </span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={!isShippingFormValid}
                        className="w-full py-4 bg-foreground text-background border border-foreground text-xs font-bold tracking-widest uppercase hover:bg-transparent hover:text-foreground transition-all duration-300 flex items-center justify-center gap-2 rounded-none mt-8 disabled:bg-zinc-100 disabled:text-zinc-400 disabled:border-zinc-100 disabled:cursor-not-allowed"
                      >
                        CONTINUE TO PAYMENT <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  )}

                  {step === 1 && (
                    <div className="space-y-8">
                      <div className="flex justify-between items-center">
                        <h2 className="text-lg font-bold tracking-widest uppercase">Select Payment Mode</h2>
                        <span className="text-xs text-muted-text flex items-center gap-1.5 font-medium">
                          <Lock className="w-3.5 h-3.5" /> SECURE CHANNEL
                        </span>
                      </div>

                      {/* Payment Mode Selector */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Online Payment - Temporarily disabled, kept intact for re-enabling */}
                        <button
                          type="button"
                          disabled={true}
                          aria-disabled="true"
                          className="flex items-center gap-4 p-5 border text-left rounded-none transition-all duration-300 bg-zinc-50/70 border-card-border/60 opacity-60 cursor-not-allowed select-none relative"
                        >
                          <div className="w-4 h-4 rounded-full border border-card-border flex items-center justify-center shrink-0">
                            {/* Disabled state radio */}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <p className="text-xs font-bold uppercase tracking-widest text-muted-text">Online Payment</p>
                              <span className="text-[9px] font-bold uppercase tracking-wider bg-zinc-200/80 text-zinc-600 px-2 py-0.5 rounded-full shrink-0">
                                Available Soon
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-text/80 mt-1 tracking-wider">Cards, UPI, Netbanking, Wallets via Razorpay</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPaymentMethod("cod");
                            setUtrError("");
                          }}
                          className={`flex items-center gap-4 p-5 border text-left rounded-none transition-all duration-300 bg-transparent ${
                            paymentMethod === "cod"
                              ? "border-accent bg-accent/5"
                              : "border-card-border hover:border-muted-text"
                          }`}
                        >
                          <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            paymentMethod === "cod" ? "border-accent" : "border-card-border"
                          }`}>
                            {paymentMethod === "cod" && <div className="w-2 h-2 rounded-full bg-accent"></div>}
                          </div>
                          <div>
                            <p className="text-xs font-bold uppercase tracking-widest text-foreground">Cash on Delivery (COD)</p>
                            <p className="text-[11px] text-muted-text mt-1 tracking-wider">Pay in cash upon delivery</p>
                          </div>
                        </button>
                      </div>

                      {/* Razorpay Payment Flow */}
                      {paymentMethod === "razorpay" && (
                        <div className="p-5 border border-card-border bg-[#f9f8f6] space-y-3 animate-fadeIn duration-500">
                          <p className="text-xs font-bold uppercase tracking-widest text-foreground flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-accent" /> Secure Razorpay Checkout Selected
                          </p>
                          <p className="text-xs text-muted-text tracking-wider leading-relaxed pt-1">
                            Upon clicking &quot;Place Order&quot;, a secure Razorpay payment window will open where you can pay instantly using your preferred UPI app, Credit/Debit card, Netbanking, or mobile wallets.
                          </p>
                          <p className="text-[11px] text-muted-text italic">
                            Do not close or refresh the window while payment is processing.
                          </p>
                        </div>
                      )}

                      {/* Cash on Delivery Flow */}
                      {paymentMethod === "cod" && (
                        <div className="p-5 border border-card-border bg-[#f9f8f6] space-y-2 animate-fadeIn duration-500">
                          <p className="text-xs font-bold uppercase tracking-widest text-foreground flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-green-600" /> Cash on Delivery Selected
                          </p>
                          <p className="text-xs text-muted-text tracking-wider leading-relaxed pt-1">
                            Your order will be processed immediately. You will pay the courier partner the exact total amount of{" "}
                            <span className="text-foreground font-bold">{formatPrice(totalAmount)}</span> in cash upon receiving your package.
                          </p>
                        </div>
                      )}

                      {checkoutError && (
                        <div className="p-4 border border-accent/20 bg-accent/5 text-accent text-xs tracking-wider leading-relaxed text-center font-medium uppercase mt-4">
                          {checkoutError}
                        </div>
                      )}

                      {/* Action buttons */}
                      <div className="flex gap-4 pt-4">
                        <button
                          type="button"
                          onClick={() => {
                            setStep(0);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          className="px-6 py-4 border border-card-border bg-transparent text-foreground text-xs font-bold tracking-widest uppercase hover:border-foreground transition-all duration-300 rounded-none w-1/3"
                        >
                          BACK
                        </button>
                        
                        <button
                          type="button"
                          disabled={orderLoading}
                          onClick={handlePlaceOrder}
                          className="flex-1 py-4 bg-foreground text-background border border-foreground text-xs font-bold tracking-widest uppercase hover:bg-transparent hover:text-foreground transition-all duration-300 flex items-center justify-center gap-2 rounded-none disabled:bg-zinc-100 disabled:text-zinc-400"
                        >
                          {orderLoading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" /> PLACING ORDER...
                            </>
                          ) : (
                            paymentMethod === "upi" ? "SUBMIT & COMPLETE CHECKOUT" : "CONFIRM & PLACE ORDER"
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Summary Panel */}
                <div className="lg:col-span-5">
                  <div className="border border-card-border bg-white p-6 rounded-none sticky top-28 space-y-6">
                    <h3 className="text-xs font-bold tracking-[0.2em] uppercase text-foreground border-b border-card-border pb-3">
                      Order Summary ({cartItems.length})
                    </h3>

                    {/* Cart Items list */}
                    <div className="max-h-60 overflow-y-auto divide-y divide-card-border pr-1 no-scrollbar">
                      {cartItems.map((item) => {
                        const itemPrice = item.variant?.sale_price || item.variant?.price || item.product?.sale_price || item.product?.price || 0;
                        const dbImages = item.product?.product_images ? item.product.product_images.map(img => img.image_url) : [];
                        const mainImage = item.product?.images?.[0] || (dbImages.length > 0 ? dbImages[0] : "/Images/clothing.jpg");
                        return (
                          <div key={item.id} className="flex gap-4 py-3 first:pt-0 last:pb-0 items-center">
                            <div className="w-12 h-14 bg-[#f9f8f6] relative shrink-0 border border-card-border overflow-hidden">
                              <img
                                src={mainImage}
                                alt={item.product?.name || "Product"}
                                className="w-full h-full object-cover object-center"
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <h4 className="text-[11px] font-bold uppercase tracking-widest text-foreground truncate">
                                {item.product?.name}
                              </h4>
                              <p className="text-[10px] text-muted-text font-bold uppercase tracking-widest mt-1">
                                {item.variant?.size && `Size: ${item.variant.size}`}
                                {item.variant?.color && ` • Color: ${item.variant.color}`}
                              </p>
                              <p className="text-[10px] text-muted-text mt-1 tracking-wider">
                                {item.quantity} x {formatPrice(itemPrice)}
                              </p>
                            </div>
                            <div className="text-[11px] font-bold tracking-wider text-foreground">
                              {formatPrice(itemPrice * item.quantity)}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Coupon Box */}
                    <div className="border-t border-card-border pt-4 space-y-3">
                      {appliedCoupon ? (
                        <div className="flex items-center justify-between p-3 border border-card-border bg-[#f9f8f6]">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-green-600" />
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground font-mono">
                                {appliedCoupon.code} APPLIED
                              </p>
                              <p className="text-[9px] text-green-600 tracking-wider">
                                Save {appliedCoupon.discount_type === "percentage" ? `${appliedCoupon.discount_value}%` : formatPrice(appliedCoupon.discount_value)}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleRemoveCoupon}
                            className="text-[10px] font-bold uppercase tracking-widest text-muted-text hover:text-accent transition-colors"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={handleApplyCoupon} className="flex gap-2">
                          <input
                            type="text"
                            value={couponCode}
                            onChange={(e) => {
                              setCouponCode(e.target.value.toUpperCase());
                              if (couponError) setCouponError(null);
                            }}
                            placeholder="PROMO CODE (e.g. WELCOME10)"
                            className="custom-input text-xs tracking-wider flex-1 py-2 px-3 bg-white"
                          />
                          <button
                            type="submit"
                            disabled={couponLoading || !couponCode.trim()}
                            className="px-4 bg-foreground hover:bg-[#27272a] border border-foreground text-background text-[10px] font-bold tracking-widest uppercase transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {couponLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "APPLY"}
                          </button>
                        </form>
                      )}
                      {couponError && (
                        <p className="text-accent text-[10px] tracking-wider font-medium pl-1">{couponError}</p>
                      )}
                    </div>

                    {/* Order Price Breakdown */}
                    <div className="border-t border-card-border pt-4 space-y-2.5 text-xs">
                      <div className="flex justify-between text-muted-text">
                        <span className="tracking-wider">Subtotal</span>
                        <span className="font-semibold">{formatPrice(subtotal)}</span>
                      </div>
                      
                      {appliedCoupon && (
                        <div className="flex justify-between text-green-600">
                          <span className="tracking-wider">Promo Discount</span>
                          <span className="font-semibold">-{formatPrice(discount)}</span>
                        </div>
                      )}

                      <div className="flex justify-between text-muted-text">
                        <span className="tracking-wider">Shipping</span>
                        <span className="font-semibold">
                          {shippingCharge === 0 ? "FREE" : formatPrice(shippingCharge)}
                        </span>
                      </div>

                      <div className="flex justify-between text-foreground border-t border-card-border pt-3 text-sm font-bold items-start">
                        <div className="flex flex-col">
                          <span className="tracking-widest uppercase">Total Due</span>
                          <span className="text-[10px] text-muted-text tracking-wider font-normal mt-0.5">
                            (Inclusive of GST)
                          </span>
                          {storeSettings.gst_number && (
                            <span className="text-[9px] text-muted-text font-mono tracking-widest uppercase mt-1">
                              GSTIN: {storeSettings.gst_number}
                            </span>
                          )}
                        </div>
                        <span className="text-base tracking-wider">{formatPrice(totalAmount)}</span>
                      </div>
                    </div>
                  </div>
                </div>

              </div>
            </>
          ) : (
            
            /* Step 2: CONFIRMED Success Screen */
            <div className="max-w-2xl mx-auto text-center space-y-8 py-12 animate-fadeIn duration-500">
              
              {/* Checkmark or Verification shield animation container */}
              <div className="relative inline-block">
                <div className={`absolute -inset-2 rounded-full blur-xl ${
                  placedOrder?.paymentMethod === "upi" ? "bg-accent/20" : "bg-green-500/20"
                }`}></div>
                
                {placedOrder?.paymentMethod === "upi" ? (
                  <div className="relative border-2 border-accent bg-white p-6 rounded-full inline-block">
                    <Info className="w-12 h-12 text-accent" />
                  </div>
                ) : (
                  <div className="relative border-2 border-green-500 bg-white p-6 rounded-full inline-block">
                    <CheckCircle className="w-12 h-12 text-green-500" />
                  </div>
                )}
              </div>

              {/* Title & Status Message */}
              <div className="space-y-3">
                <h1 className="text-xs font-bold uppercase tracking-[0.25em] text-muted-text">
                  Checkout Complete
                </h1>
                
                {placedOrder?.paymentMethod === "upi" ? (
                  <>
                    <h2 className="text-2xl md:text-3xl font-extrabold tracking-widest uppercase text-foreground">
                      AWAITING PAYMENT VERIFICATION
                    </h2>
                    <p className="text-muted-text text-sm max-w-lg mx-auto tracking-wider leading-relaxed pt-2">
                      Your order has been registered successfully. Our administrative desk will verify your UPI Transaction UTR Reference (<strong>{placedOrder.utr}</strong>) within 24 hours to confirm your shipment.
                    </p>
                  </>
                ) : placedOrder?.paymentMethod === "razorpay" ? (
                  <>
                    <h2 className="text-2xl md:text-3xl font-extrabold tracking-widest uppercase text-green-600">
                      ORDER PAID SUCCESSFULLY
                    </h2>
                    <p className="text-muted-text text-sm max-w-lg mx-auto tracking-wider leading-relaxed pt-2">
                      Thank you for your purchase. Your payment reference (<strong>{placedOrder.utr}</strong>) has been verified. Your order is confirmed and is being processed for dispatch.
                    </p>
                  </>
                ) : (
                  <>
                    <h2 className="text-2xl md:text-3xl font-extrabold tracking-widest uppercase text-foreground">
                      ORDER CONFIRMED
                    </h2>
                    <p className="text-muted-text text-sm max-w-lg mx-auto tracking-wider leading-relaxed pt-2">
                      Thank you for your purchase. Your Cash on Delivery order is confirmed and is being processed for dispatch. We will coordinate details with you shortly.
                    </p>
                  </>
                )}
              </div>

              {/* Order Receipt Details Card */}
              <div className="border border-card-border bg-[#f9f8f6] p-6 text-left space-y-6">
                <div className="flex justify-between items-center border-b border-card-border pb-3 text-xs tracking-wider">
                  <span className="text-muted-text font-bold uppercase">Order Reference</span>
                  <span className="text-foreground font-mono font-bold">{placedOrder?.orderNumber}</span>
                </div>

                <div className="space-y-4">
                  <div>
                    <h4 className="text-muted-text text-[10px] font-bold uppercase tracking-widest">Shipping Destination</h4>
                    <p className="text-xs text-foreground mt-1.5 font-bold tracking-wider uppercase">
                      {placedOrder?.shippingAddress?.full_name}
                    </p>
                    <p className="text-xs text-muted-text mt-1 leading-relaxed tracking-wider">
                      {placedOrder?.shippingAddress?.address_line1}
                      {placedOrder?.shippingAddress?.address_line2 && `, ${placedOrder?.shippingAddress?.address_line2}`}
                      <br />
                      {placedOrder?.shippingAddress?.city}, {placedOrder?.shippingAddress?.state} - {placedOrder?.shippingAddress?.pincode}
                    </p>
                    <p className="text-xs text-muted-text mt-1 font-bold">
                      Phone: {placedOrder?.shippingAddress?.phone}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-4 border-t border-card-border pt-4">
                    <div>
                      <h4 className="text-muted-text text-[10px] font-bold uppercase tracking-widest">Billing Mode</h4>
                      <p className="text-xs text-foreground font-bold uppercase tracking-wider mt-1.5">
                        {placedOrder?.paymentMethod === "upi" ? "UPI Transfer" : placedOrder?.paymentMethod === "razorpay" ? "Online Payment (Razorpay)" : "Cash on Delivery"}
                      </p>
                      {(placedOrder?.paymentMethod === "upi" || placedOrder?.paymentMethod === "razorpay") && (
                        <p className="text-[10px] text-accent font-mono mt-1 tracking-widest font-semibold">
                          REF ID: {placedOrder.utr}
                        </p>
                      )}
                    </div>

                    <div>
                      <h4 className="text-muted-text text-[10px] font-bold uppercase tracking-widest">Total Transaction</h4>
                      <p className="text-xs text-accent font-extrabold tracking-wider mt-1.5">
                        {formatPrice(placedOrder?.totals?.total || 0)}
                      </p>
                    </div>
                  </div>

                  {/* Items summary */}
                  <div className="border-t border-card-border pt-4">
                    <h4 className="text-muted-text text-[10px] font-bold uppercase tracking-widest mb-2">Items Included</h4>
                    <div className="space-y-2">
                      {placedOrder?.items?.map((item) => (
                        <div key={item.id} className="flex justify-between items-center text-xs tracking-wider">
                          <span className="text-muted-text truncate max-w-xs uppercase font-bold text-[10px]">
                            {item.product?.name} <span className="text-muted-text">({item.quantity}x)</span>
                          </span>
                          <span className="text-muted-text font-medium">
                            {formatPrice((item.price || item.variant?.sale_price || item.variant?.price || item.product?.sale_price || item.product?.price || 0) * item.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col md:flex-row gap-4 justify-center items-center pt-4">
                <Link
                  href="/shop"
                  className="w-full md:w-auto px-8 py-3 bg-foreground text-background border border-foreground text-xs font-bold tracking-widest uppercase hover:bg-transparent hover:text-foreground transition-all duration-300 rounded-none text-center"
                >
                  CONTINUE SHOPPING
                </Link>
              </div>

            </div>
          )}

        </div>
      </div>
      
      <Footer />
    </SmoothScroll>
  );
}
