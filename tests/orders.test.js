const { app, request, registerUser } = require('./setup');

describe('Orders API', () => {
  let userToken;
  let productId;
  let productPrice;
  let orderId;

  beforeAll(async () => {
    // Register a user for order tests
    const { token } = await registerUser();
    userToken = token;

    // Get a product id
    const prodRes = await request(app).get('/api/products');
    productId = prodRes.body.data.products[0].id;
    productPrice = prodRes.body.data.products[0].price;

    // Add product to cart
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });
  });

  it('should create an order from cart', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
        shippingMethod: 'convenience_store',
        isRemoteArea: true,
        isExpress: true,
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body).toHaveProperty('message');
    expect(res.body.data).toHaveProperty('id');
    expect(res.body.data).toHaveProperty('order_no');
    expect(res.body.data).toHaveProperty('subtotal', productPrice);
    expect(res.body.data).toHaveProperty(
      'shipping_fee',
      (productPrice >= 1500 ? 0 : 60) + 200 + 250
    );
    expect(res.body.data).toHaveProperty('shipping_method', 'convenience_store');
    expect(res.body.data).toHaveProperty('is_remote_area', true);
    expect(res.body.data).toHaveProperty('is_express', true);
    expect(res.body.data).toHaveProperty('total_amount');
    expect(res.body.data.total_amount).toBe(
      res.body.data.subtotal + res.body.data.shipping_fee
    );
    expect(res.body.data).toHaveProperty('status', 'pending');
    expect(res.body.data).toHaveProperty('items');
    expect(Array.isArray(res.body.data.items)).toBe(true);

    orderId = res.body.data.id;
  });

  it('should fail to create order with empty cart', async () => {
    // The cart was already cleared by the previous order
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
        shippingMethod: 'home_delivery',
        isRemoteArea: false,
        isExpress: false,
      });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error');
  });

  it('should fail to create order without auth', async () => {
    const res = await request(app)
      .post('/api/orders')
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
      });

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).not.toBeNull();
  });

  it('should get order list', async () => {
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body.data).toHaveProperty('orders');
    expect(Array.isArray(res.body.data.orders)).toBe(true);
    expect(res.body.data.orders.length).toBeGreaterThan(0);
  });

  it('should get order detail', async () => {
    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body.data).toHaveProperty('id', orderId);
    expect(res.body.data).toHaveProperty('order_no');
    expect(res.body.data).toHaveProperty('subtotal', productPrice);
    expect(res.body.data).toHaveProperty('shipping_fee');
    expect(res.body.data).toHaveProperty('shipping_method', 'convenience_store');
    expect(res.body.data).toHaveProperty('is_remote_area', true);
    expect(res.body.data).toHaveProperty('is_express', true);
    expect(res.body.data.total_amount).toBe(
      res.body.data.subtotal + res.body.data.shipping_fee
    );
    expect(res.body.data).toHaveProperty('items');
    expect(Array.isArray(res.body.data.items)).toBe(true);
  });

  it('should return 404 for non-existent order', async () => {
    const res = await request(app)
      .get('/api/orders/non-existent-order-id')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error');
  });

  it('should not return another member order detail', async () => {
    const other = await registerUser();

    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${other.token}`);

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error', 'NOT_FOUND');
  });

  it('should reject non-string recipient fields', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: { first: '測試' },
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
        shippingMethod: 'home_delivery',
        isRemoteArea: false,
        isExpress: false,
      });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error', 'VALIDATION_ERROR');
  });

  it('should hide mock payment outside the test environment', async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const res = await request(app)
        .patch(`/api/orders/${orderId}/pay`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ action: 'success' });

      expect(res.status).toBe(404);
      expect(res.body).toHaveProperty('data', null);
      expect(res.body).toHaveProperty('error', 'NOT_FOUND');
    } finally {
      process.env.NODE_ENV = originalEnv;
    }
  });

  it('should mock payment once in the test environment', async () => {
    const res = await request(app)
      .patch(`/api/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'success' });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('error', null);
    expect(res.body.data).toHaveProperty('status', 'paid');

    const again = await request(app)
      .patch(`/api/orders/${orderId}/pay`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ action: 'fail' });

    expect(again.status).toBe(400);
    expect(again.body).toHaveProperty('error', 'INVALID_STATUS');
  });
});

describe('Orders API - coupon', () => {
  let token;
  let productId;

  beforeEach(async () => {
    ({ token } = await registerUser());
    const prodRes = await request(app).get('/api/products');
    productId = prodRes.body.data.products[0].id;
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId, quantity: 1 });
  });

  const order = (extra = {}) => request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${token}`)
    .send({
      recipientName: 'Test',
      recipientEmail: 'test@example.com',
      recipientAddress: 'Taipei',
      shippingMethod: 'home_delivery',
      isRemoteArea: false,
      isExpress: false,
      ...extra
    });

  it('無效優惠碼回傳 400 且購物車保留', async () => {
    const res = await order({ couponCode: 'NOPE' });
    expect(res.status).toBe(400);
    expect(res.body.data).toBeNull();

    const cart = await request(app).get('/api/cart').set('Authorization', `Bearer ${token}`);
    expect(cart.body.data.items).toHaveLength(1);
  });

  it('未帶優惠碼時 discount 為 0、coupon_code 為 null', async () => {
    const res = await order();
    expect(res.status).toBe(201);
    expect(res.body.data.discount).toBe(0);
    expect(res.body.data.coupon_code).toBeNull();
  });

  it('成功使用優惠碼：折扣、運費與總額正確，並存入訂單', async () => {
    const { calculateCoupon } = require('../src/utils/coupon');
    const { calculateShipping } = require('../src/utils/shipping');
    const prodRes = await request(app).get('/api/products');
    const subtotal = prodRes.body.data.products[0].price;
    const expectedDiscount = calculateCoupon({ subtotal, couponCode: 'SPRING10' }).discount;
    const expectedShipping = calculateShipping({
      subtotal: subtotal - expectedDiscount, method: 'home_delivery'
    }).shippingFee;

    const res = await order({ couponCode: 'spring10' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      subtotal,
      discount: expectedDiscount,
      coupon_code: 'SPRING10',
      shipping_fee: expectedShipping,
      total_amount: subtotal - expectedDiscount + expectedShipping
    });

    const detail = await request(app)
      .get(`/api/orders/${res.body.data.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(detail.body.data).toMatchObject({
      discount: expectedDiscount,
      coupon_code: 'SPRING10',
      total_amount: subtotal - expectedDiscount + expectedShipping
    });
  });

  it('couponCode 型別錯誤回傳 400', async () => {
    const res = await order({ couponCode: 123 });
    expect(res.status).toBe(400);
  });
});

describe('Orders API - list filter and paging', () => {
  let token;

  const list = (query = '') => request(app)
    .get(`/api/orders${query}`)
    .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ({ token } = await registerUser());
    const prodRes = await request(app).get('/api/products');
    const productId = prodRes.body.data.products[0].id;
    const created = [];
    for (let i = 0; i < 3; i++) {
      await request(app).post('/api/cart').set('Authorization', `Bearer ${token}`).send({ productId, quantity: 1 });
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          recipientName: 'T', recipientEmail: 't@example.com', recipientAddress: 'Taipei',
          shippingMethod: 'home_delivery', isRemoteArea: false, isExpress: false
        });
      created.push(res.body.data.id);
    }
    await request(app)
      .patch(`/api/orders/${created[0]}/pay`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'success' });
  });

  it('預設第 1 頁、每頁 10 筆並含 pagination', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body.data.pagination).toEqual({ page: 1, limit: 10, total: 3, totalPages: 1 });
    expect(res.body.data.orders).toHaveLength(3);
  });

  it('status 篩選只回傳符合狀態的訂單', async () => {
    const res = await list('?status=paid');
    expect(res.status).toBe(200);
    expect(res.body.data.orders).toHaveLength(1);
    expect(res.body.data.orders[0].status).toBe('paid');
    expect(res.body.data.pagination.total).toBe(1);
  });

  it('分頁：limit=2 第 2 頁剩 1 筆，limit 超過 50 以 50 計', async () => {
    const page2 = await list('?page=2&limit=2');
    expect(page2.body.data.orders).toHaveLength(1);
    expect(page2.body.data.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });

    const capped = await list('?limit=100');
    expect(capped.body.data.pagination.limit).toBe(50);
  });

  it('不合法的 status、page、limit 回傳 400', async () => {
    for (const q of ['?status=unknown', '?status=', '?page=0', '?page=1.5', '?limit=-1', '?limit=abc']) {
      const res = await list(q);
      expect(res.status, q).toBe(400);
      expect(res.body.data).toBeNull();
    }
  });
});
