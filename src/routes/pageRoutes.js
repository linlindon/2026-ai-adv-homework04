const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { buildAioFormHtml, verifyCheckMacValue, ECPAY_CONFIG } = require('../utils/ecpay');
const {
  findOrderForUser,
  findOrderByMerchantTradeNo,
  getOrderItemSummaries
} = require('../services/orderService');
const { markOrderPaid } = require('../services/paymentService');
const router = express.Router();

// Helper to render with front layout
function renderFront(res, page, locals = {}) {
  res.render('pages/' + page, { layout: 'front', ...locals }, function (err, body) {
    if (err) return res.status(500).send(err.message);
    res.render('layouts/front', { body, ...locals });
  });
}

// Helper to render with admin layout
function renderAdmin(res, page, locals = {}) {
  res.render('pages/admin/' + page, locals, function (err, body) {
    if (err) return res.status(500).send(err.message);
    res.render('layouts/admin', { body, ...locals });
  });
}

// Front pages
router.get('/', function (req, res) {
  renderFront(res, 'index', { title: '首頁', pageScript: 'index' });
});

router.get('/products/:id', function (req, res) {
  renderFront(res, 'product-detail', {
    title: '商品詳情',
    pageScript: 'product-detail',
    productId: req.params.id
  });
});

router.get('/cart', function (req, res) {
  renderFront(res, 'cart', { title: '購物車', pageScript: 'cart' });
});

router.get('/checkout', function (req, res) {
  renderFront(res, 'checkout', { title: '結帳', pageScript: 'checkout' });
});

router.get('/login', function (req, res) {
  renderFront(res, 'login', { title: '登入', pageScript: 'login' });
});

router.get('/orders', function (req, res) {
  renderFront(res, 'orders', { title: '我的訂單', pageScript: 'orders' });
});

router.get('/orders/:id', function (req, res) {
  renderFront(res, 'order-detail', {
    title: '訂單詳情',
    pageScript: 'order-detail',
    orderId: req.params.id,
    paymentResult: req.query.payment || ''
  });
});

// ECPay payment form page. Fetched by public/js/api.js with the member token,
// because the form exposes the order total, items and MerchantTradeNo.
router.get('/ecpay/payment/:orderId', authMiddleware, function (req, res) {
  const order = findOrderForUser(req.params.orderId, req.user.userId);
  if (!order) {
    return res.status(404).send('訂單不存在');
  }
  if (order.status !== 'pending') {
    return res.redirect('/orders/' + order.id);
  }
  const items = getOrderItemSummaries(order.id);
  const html = buildAioFormHtml(order, items);
  res.type('text/html').send(html);
});

// ECPay server-to-server payment result callback (ReturnURL).
// ECPay keeps retrying until it receives "1|OK".
router.post('/ecpay/notify', function (req, res) {
  const params = req.body || {};

  if (!verifyCheckMacValue(params, ECPAY_CONFIG.hashKey, ECPAY_CONFIG.hashIV)) {
    console.error('[ECPay] notify CheckMacValue mismatch');
    return res.type('text/plain').send('0|CheckMacValue error');
  }

  const order = findOrderByMerchantTradeNo(params.MerchantTradeNo);
  if (!order) {
    console.error('[ECPay] notify unknown MerchantTradeNo:', params.MerchantTradeNo);
    return res.type('text/plain').send('0|order not found');
  }

  // RtnCode 1 is the only paid result; other codes (e.g. ATM code issued) are just acknowledged
  if (params.RtnCode === '1') {
    if (Number(params.TradeAmt) !== order.total_amount) {
      console.error('[ECPay] notify TradeAmt mismatch for order', order.id);
      return res.type('text/plain').send('0|TradeAmt mismatch');
    }
    markOrderPaid(order.id);
  }

  res.type('text/plain').send('1|OK');
});

// Admin pages
router.get('/admin/products', function (req, res) {
  renderAdmin(res, 'products', {
    title: '商品管理',
    pageScript: 'admin-products',
    currentPath: '/admin/products'
  });
});

router.get('/admin/orders', function (req, res) {
  renderAdmin(res, 'orders', {
    title: '訂單管理',
    pageScript: 'admin-orders',
    currentPath: '/admin/orders'
  });
});

module.exports = router;
