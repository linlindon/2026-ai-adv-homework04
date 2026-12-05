const { calculateCoupon, normalizeCouponCode } = require('../src/utils/coupon');
const { calculateShipping, SHIPPING_METHODS } = require('../src/utils/shipping');

describe('Coupon module', () => {
  it('FLOWER100：滿 800 折 100，799 無效', () => {
    expect(calculateCoupon({ subtotal: 800, couponCode: 'FLOWER100' })).toMatchObject({
      valid: true, code: 'FLOWER100', discount: 100, discountedSubtotal: 700
    });
    expect(calculateCoupon({ subtotal: 799, couponCode: 'FLOWER100' }).valid).toBe(false);
  });

  it('SPRING10：九折、四捨五入、上限 300', () => {
    const discount = subtotal => calculateCoupon({ subtotal, couponCode: 'SPRING10' }).discount;
    expect(discount(1000)).toBe(100);
    expect(discount(1234)).toBe(123);
    expect(discount(1235)).toBe(124);
    expect(discount(3500)).toBe(300);
    expect(discount(3000)).toBe(300);
  });

  it('SUMMER50 已失效、未知代碼無效、非字串無效', () => {
    expect(calculateCoupon({ subtotal: 1000, couponCode: 'SUMMER50' })).toMatchObject({ valid: false });
    expect(calculateCoupon({ subtotal: 1000, couponCode: 'NOPE' }).valid).toBe(false);
    expect(calculateCoupon({ subtotal: 1000, couponCode: 123 }).valid).toBe(false);
    expect(calculateCoupon({ subtotal: 1000, couponCode: '__proto__' }).valid).toBe(false);
  });

  it('不分大小寫並回傳大寫代碼', () => {
    expect(normalizeCouponCode(' flower100 ')).toBe('FLOWER100');
    expect(calculateCoupon({ subtotal: 800, couponCode: 'flower100' }).code).toBe('FLOWER100');
  });

  it('折扣不超過小計', () => {
    expect(calculateCoupon({ subtotal: 50, couponCode: 'SPRING10' }).discount).toBe(5);
  });

  it('搭配運費：免運以折扣後小計判斷', () => {
    const ship = subtotal => calculateShipping({ subtotal, method: SHIPPING_METHODS.HOME_DELIVERY }).shippingFee;
    expect(ship(calculateCoupon({ subtotal: 1550, couponCode: 'FLOWER100' }).discountedSubtotal)).toBe(120);
    expect(ship(calculateCoupon({ subtotal: 1600, couponCode: 'FLOWER100' }).discountedSubtotal)).toBe(0);
  });
});
