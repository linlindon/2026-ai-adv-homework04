const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Thrown from inside the order transaction so the route can answer 400 STOCK_INSUFFICIENT
class StockInsufficientError extends Error {
  constructor(productNames) {
    super(`以下商品庫存不足：${productNames.join(', ')}`);
    this.name = 'StockInsufficientError';
    this.productNames = productNames;
  }
}

function generateOrderNo() {
  // Use Taipei date so the order number matches ECPay MerchantTradeDate
  const dateStr = new Date()
    .toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(/-/g, '');
  const random = uuidv4().slice(0, 5).toUpperCase();
  return `ORD-${dateStr}-${random}`;
}

function serializeOrder(order) {
  return {
    ...order,
    is_remote_area: Boolean(order.is_remote_area),
    is_express: Boolean(order.is_express)
  };
}

function findOrderById(orderId) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
}

function findOrderForUser(orderId, userId) {
  return db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(orderId, userId);
}

function findOrderByMerchantTradeNo(merchantTradeNo) {
  return db.prepare('SELECT * FROM orders WHERE merchant_trade_no = ?').get(merchantTradeNo);
}

/**
 * List a member's orders, newest first, with optional status filter and paging.
 * Returns { orders, total } where total counts all matches before paging.
 */
function listOrdersForUser(userId, { status, limit, offset } = {}) {
  const where = status ? 'WHERE user_id = ? AND status = ?' : 'WHERE user_id = ?';
  const params = status ? [userId, status] : [userId];

  const total = db.prepare(`SELECT COUNT(*) AS count FROM orders ${where}`).get(...params).count;
  const orders = db.prepare(
    `SELECT id, order_no, subtotal, discount, coupon_code, shipping_fee, shipping_method,
            is_remote_area, is_express, total_amount, status, created_at
     FROM orders ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  ).all(...params, limit ?? -1, offset ?? 0);

  return { orders, total };
}

function getOrderItems(orderId) {
  return db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
}

function getOrderItemSummaries(orderId) {
  return db.prepare(
    'SELECT product_name, product_price, quantity FROM order_items WHERE order_id = ?'
  ).all(orderId);
}

// Cart items joined with the current product price and stock
function getCheckoutItems(userId) {
  return db.prepare(
    `SELECT ci.id, ci.product_id, ci.quantity,
            p.name as product_name, p.price as product_price, p.stock as product_stock
     FROM cart_items ci
     JOIN products p ON ci.product_id = p.id
     WHERE ci.user_id = ?`
  ).all(userId);
}

function findInsufficientItems(cartItems) {
  return cartItems.filter(item => item.quantity > item.product_stock);
}

/**
 * Create an order from the member's cart in one transaction:
 * insert order → snapshot items → deduct stock → clear cart.
 * Amounts must already be calculated by the caller.
 * Throws StockInsufficientError (and rolls back) when stock no longer covers the cart.
 */
function createOrderFromCart({ userId, recipient, delivery, cartItems, subtotal, discount = 0, couponCode = null, shipping }) {
  const orderId = uuidv4();
  const orderNo = generateOrderNo();
  const merchantTradeNo = orderNo.replace(/-/g, '');

  const insertOrder = db.prepare(
    `INSERT INTO orders (
       id, order_no, user_id, recipient_name, recipient_email, recipient_address,
       subtotal, shipping_fee, shipping_method, is_remote_area, is_express,
       total_amount, merchant_trade_no, coupon_code, discount
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertItem = db.prepare(
    `INSERT INTO order_items (id, order_id, product_id, product_name, product_price, quantity)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  // The stock guard makes check-and-deduct a single atomic statement
  const updateStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
  const clearCart = db.prepare('DELETE FROM cart_items WHERE user_id = ?');

  db.transaction(() => {
    const insufficientItems = findInsufficientItems(getCheckoutItems(userId));
    if (insufficientItems.length > 0) {
      throw new StockInsufficientError(insufficientItems.map(item => item.product_name));
    }

    insertOrder.run(
      orderId,
      orderNo,
      userId,
      recipient.name,
      recipient.email,
      recipient.address,
      subtotal,
      shipping.shippingFee,
      delivery.method,
      delivery.isRemoteArea ? 1 : 0,
      delivery.isExpress ? 1 : 0,
      shipping.totalAmount,
      merchantTradeNo,
      couponCode,
      discount
    );

    for (const item of cartItems) {
      insertItem.run(uuidv4(), orderId, item.product_id, item.product_name, item.product_price, item.quantity);
      const deducted = updateStock.run(item.quantity, item.product_id, item.quantity);
      if (deducted.changes === 0) {
        throw new StockInsufficientError([item.product_name]);
      }
    }

    clearCart.run(userId);
  })();

  return orderId;
}

/**
 * Move a pending order to a final unpaid status and put the snapshotted
 * quantities back into stock, in one transaction.
 * Returns false when the order is no longer pending (already handled).
 */
function failOrderAndRestoreStock(orderId, status = 'failed') {
  const updateStatus = db.prepare("UPDATE orders SET status = ? WHERE id = ? AND status = 'pending'");
  const restoreStock = db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?');
  const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?');

  return db.transaction(() => {
    if (updateStatus.run(status, orderId).changes === 0) {
      return false;
    }

    for (const item of items.all(orderId)) {
      restoreStock.run(item.quantity, item.product_id);
    }

    return true;
  })();
}

module.exports = {
  StockInsufficientError,
  generateOrderNo,
  serializeOrder,
  findOrderById,
  findOrderForUser,
  findOrderByMerchantTradeNo,
  listOrdersForUser,
  getOrderItems,
  getOrderItemSummaries,
  getCheckoutItems,
  findInsufficientItems,
  createOrderFromCart,
  failOrderAndRestoreStock
};
