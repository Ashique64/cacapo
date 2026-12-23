/**
 * Shared product & variant pricing helper.
 * Prices in Supabase are stored in paise (1 INR = 100 paise).
 * Calculates regular price, active sale/override price, and discount percentage.
 */

export function formatPriceValue(paise) {
  return ((paise || 0) / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function getProductPricing(product, variant = null) {
  if (!product) {
    return {
      activePrice: 0,
      originalPrice: null,
      displayPrice: "0",
      displayOriginalPrice: null,
      discountPercent: 0,
      isOnSale: false,
    };
  }

  let regularPrice = variant && variant.price ? Number(variant.price) : Number(product.price || 0);
  let salePrice =
    variant && variant.sale_price
      ? Number(variant.sale_price)
      : product.sale_price
        ? Number(product.sale_price)
        : null;

  // On product cards (no variant selected), check variant-level sale_price if product-level is not set
  if (!variant && (!salePrice || salePrice >= regularPrice) && Array.isArray(product.variants) && product.variants.length > 0) {
    const saleVariant = product.variants.find(
      (v) => v.sale_price && Number(v.sale_price) > 0 && Number(v.sale_price) < Number(v.price || regularPrice)
    );
    if (saleVariant) {
      regularPrice = Number(saleVariant.price || regularPrice);
      salePrice = Number(saleVariant.sale_price);
    }
  }

  const isOnSale = Boolean(salePrice && salePrice > 0 && regularPrice > 0 && salePrice < regularPrice);
  const activePrice = isOnSale ? salePrice : salePrice && salePrice > 0 ? salePrice : regularPrice;
  const originalPrice = isOnSale ? regularPrice : null;
  const discountPercent = isOnSale
    ? Math.round(((regularPrice - salePrice) / regularPrice) * 100)
    : 0;

  return {
    activePrice,
    originalPrice,
    displayPrice: formatPriceValue(activePrice),
    displayOriginalPrice: originalPrice ? formatPriceValue(originalPrice) : null,
    discountPercent,
    isOnSale: isOnSale && discountPercent > 0,
  };
}
