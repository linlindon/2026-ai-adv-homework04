const COUPONS = Object.freeze({
  FLOWER100: Object.freeze({ type: 'fixed', amount: 100, minSubtotal: 800 }),
  SPRING10: Object.freeze({ type: 'percent', rate: 0.1, maxDiscount: 300, minSubtotal: 0 }),
  SUMMER50: Object.freeze({ type: 'fixed', amount: 50, minSubtotal: 0, expired: true })
});

function normalizeCouponCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/**
 * Calculate the discount for a coupon code against the product subtotal.
 * Never throws for bad user input; returns { valid: false, message } instead.
 * Discount applies to the subtotal only (never shipping).
 */
function calculateCoupon({ subtotal, couponCode }) {
  const code = normalizeCouponCode(couponCode);
  const coupon = Object.prototype.hasOwnProperty.call(COUPONS, code) ? COUPONS[code] : null;

  if (!coupon) {
    return { valid: false, message: '優惠碼無效' };
  }
  if (coupon.expired) {
    return { valid: false, message: '優惠碼已失效' };
  }
  if (subtotal < coupon.minSubtotal) {
    return { valid: false, message: `商品小計需滿 ${coupon.minSubtotal} 元才能使用此優惠碼` };
  }

  const raw = coupon.type === 'percent'
    ? Math.min(Math.round(subtotal * coupon.rate), coupon.maxDiscount)
    : coupon.amount;
  const discount = Math.min(raw, subtotal);

  return { valid: true, code, discount, discountedSubtotal: subtotal - discount };
}

module.exports = { COUPONS, normalizeCouponCode, calculateCoupon };
