import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import Order from '../models/Order.js';
import Cart from '../models/Cart.js';
import Product from '../models/Product.js';
import authMiddleware from '../middleware/auth.js';
import { cacheUtil } from '../config/redis.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();

const calculateShipping = (subtotal) => subtotal > 500 ? 0 : 50;

async function invalidateProductCaches(productIds = []) {
  const tasks = [
    cacheUtil.delPattern('cache:/api/products*'),
    cacheUtil.delPattern('cache:/products*'),
    cacheUtil.delPattern('search:*'),
  ];
  for (const id of productIds) {
    tasks.push(cacheUtil.delPattern(`cache:/api/products/${id}*`));
    tasks.push(cacheUtil.delPattern(`cache:/products/${id}*`));
  }
  await Promise.all(tasks);
}
const money = (value) => Number(Number(value || 0).toFixed(2));
const escapeHtml = (value) => String(value ?? '').replace(/[&<>\"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[char]));

// Public, signed invoice link. Token is scoped to one order and expires after 30 days.
router.get('/invoice/:orderId/:token', async (req, res) => {
  try {
    const payload = jwt.verify(req.params.token, process.env.JWT_SECRET);
    if (payload.purpose !== 'order-invoice' || payload.orderId !== req.params.orderId) return res.status(401).send('Invalid invoice link');
    const order = await Order.findById(req.params.orderId).populate('user', 'name phone address').populate('items.product');
    if (!order || order.user?._id?.toString() !== payload.userId) return res.status(404).send('Invoice not found');
    const subtotal = order.subtotal ?? order.items.reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0);
    const shipping = order.shippingFee ?? Math.max(0, Number(order.totalPrice || subtotal) - subtotal);
    const rows = order.items.map(item => `<tr><td>${String(item.product?.name || 'Product').replace(/[&<>\"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]))}</td><td>${item.quantity}</td><td>₹${money(item.price).toLocaleString('en-IN')}</td><td>₹${money(item.price * item.quantity).toLocaleString('en-IN')}</td></tr>`).join('');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // This isolated, server-rendered invoice enables its print control; the rest of the app keeps Helmet's stricter CSP.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice ${order._id}</title><style>body{font:15px Arial,sans-serif;color:#172033;margin:0;background:#f3f6fb}.sheet{max-width:820px;margin:32px auto;background:#fff;padding:42px;border-radius:18px;box-shadow:0 16px 50px #18243a18}.top{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #e8edf5;padding-bottom:24px}.muted{color:#64748b}.tag{color:#087e78;font-weight:700;letter-spacing:.12em}table{width:100%;border-collapse:collapse;margin:28px 0}th,td{text-align:left;padding:14px 10px;border-bottom:1px solid #e8edf5}th{background:#f7f9fc}.totals{margin-left:auto;max-width:300px}.line{display:flex;justify-content:space-between;padding:8px 0}.grand{font-size:22px;font-weight:800;border-top:2px solid #172033;margin-top:8px;padding-top:14px}.actions{display:flex;gap:10px;margin-top:28px}.actions button{border:0;border-radius:9px;padding:12px 18px;background:#102a43;color:white;font-weight:700;cursor:pointer}.actions button.secondary{background:#e9eff6;color:#102a43}@media(max-width:600px){.sheet{margin:0;padding:22px;border-radius:0}.top{flex-direction:column}th,td{padding:10px 5px;font-size:13px}}@media print{body{background:#fff}.sheet{margin:0;max-width:none;box-shadow:none;padding:10px}.actions{display:none}}</style></head><body><main class="sheet"><div class="top"><div><div class="tag">SECURECOMMERCE</div><h1>Tax Invoice / Order Receipt</h1><p class="muted">Thank you for shopping with us.</p></div><div><strong>Order #${order._id}</strong><p class="muted">${new Date(order.createdAt).toLocaleString('en-IN')}</p><p>Status: ${escapeHtml(order.status)}</p></div></div><h3>Bill to</h3><p>${escapeHtml(order.user?.name || 'Customer')}<br>${escapeHtml(order.user?.phone || '')}<br>${escapeHtml(order.shippingAddress || order.user?.address || '')}</p><table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table><div class="totals"><div class="line"><span>Subtotal</span><strong>₹${money(subtotal).toLocaleString('en-IN')}</strong></div><div class="line"><span>Shipping</span><strong>₹${money(shipping).toLocaleString('en-IN')}</strong></div><div class="line grand"><span>Total</span><strong>₹${money(order.totalPrice).toLocaleString('en-IN')}</strong></div></div><p class="muted">Payment: ${escapeHtml(order.paymentMethod || 'Cash on Delivery')}</p><div class="actions"><button onclick="window.print()">Print / Save as PDF</button><button class="secondary" onclick="window.close()">Close</button></div></main></body></html>`);
  } catch (error) { res.status(401).send('This invoice link is invalid or has expired.'); }
});

// Apply authentication middleware to remaining order routes
router.use(authMiddleware);

// Get user's orders
router.get('/', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  try {
    const orders = await Order.find({ user: req.user._id })
      .populate('items.product')
      .sort({ createdAt: -1 }); // Most recent first
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Get specific order by ID
router.get('/:orderId', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  try {
    const order = await Order.findOne({ 
      _id: req.params.orderId, 
      user: req.user._id 
    }).populate('items.product');
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// All checkout writes (stock reservation, order creation and cart clearing) commit
// together. MongoDB Atlas and the supplied local Docker stack run as replica sets.
async function createOrderFromCart({ user, shippingAddress, paymentMethod }) {
  const session = await mongoose.startSession();
  let createdOrderId;
  let changedProductIds = [];
  try {
    await session.withTransaction(async () => {
      const cart = await Cart.findOne({ user: user._id }).session(session);
      if (!cart || !cart.items.length) {
        const error = new Error('Your cart is empty.'); error.status = 400; throw error;
      }

      const productIds = cart.items.map((item) => item.product);
      const products = await Product.find({ _id: { $in: productIds }, isActive: true }).session(session);
      const productById = new Map(products.map((product) => [product._id.toString(), product]));
      const orderItems = [];
      let subtotal = 0;

      for (const cartItem of cart.items) {
        const product = productById.get(cartItem.product.toString());
        if (!product) {
          const error = new Error('A product in your cart is no longer available.'); error.status = 409; throw error;
        }
        const quantity = Number(cartItem.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) {
          const error = new Error('Cart contains an invalid quantity.'); error.status = 400; throw error;
        }

        // Atomic conditional decrement: concurrent buyers cannot both reserve
        // the last unit. The transaction rolls back all earlier decrements if
        // any later item is unavailable.
        const reserved = await Product.findOneAndUpdate(
          { _id: product._id, isActive: true, stock: { $gte: quantity } },
          { $inc: { stock: -quantity } },
          { new: true, session }
        );
        if (!reserved) {
          const error = new Error(`Insufficient stock for ${product.name}. Please refresh your cart.`);
          error.status = 409; throw error;
        }
        changedProductIds.push(product._id);
        subtotal += Number(product.price) * quantity;
        orderItems.push({ product: product._id, quantity, price: Number(product.price) });
      }

      const safeSubtotal = money(subtotal);
      const shippingFee = calculateShipping(safeSubtotal);
      const safeAddress = typeof shippingAddress === 'string' && shippingAddress.trim()
        ? shippingAddress.trim().slice(0, 500)
        : (user.address || 'No address provided');
      const safePaymentMethod = paymentMethod === 'Cash on Delivery' ? paymentMethod : 'Cash on Delivery';

      const [order] = await Order.create([{
        user: user._id,
        items: orderItems,
        subtotal: safeSubtotal,
        shippingFee,
        totalPrice: money(safeSubtotal + shippingFee),
        paymentMethod: safePaymentMethod,
        shippingAddress: safeAddress,
        status: 'pending',
      }], { session });

      // A competing checkout on the same cart will conflict/retry and then see
      // an empty cart rather than creating a duplicate order.
      cart.items = [];
      await cart.save({ session });
      createdOrderId = order._id;
    });
  } finally {
    await session.endSession();
  }

  await invalidateProductCaches(changedProductIds);
  return Order.findById(createdOrderId).populate('items.product');
}

// Create new order from cart (legacy form submission)
router.post('/order', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  try {
    await createOrderFromCart({ user: req.user });
    return res.redirect('/orders-view?success=order');
  } catch (err) {
    console.error('Place order failed:', err.message);
    const reason = err.status === 409 ? 'insufficient_stock' : err.status === 400 ? 'empty' : 'order';
    return res.redirect(`/cart-view?error=${reason}`);
  }
});

// Create new order from cart (API)
router.post('/', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  try {
    const order = await createOrderFromCart({
      user: req.user,
      shippingAddress: req.body?.shippingAddress,
      paymentMethod: req.body?.paymentMethod,
    });
    res.status(201).json(order);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('Create order failed:', err.message);
    res.status(status).json({ error: status >= 500 ? 'Failed to create order. Please try again.' : err.message });
  }
});

// Create a signed invoice link. SMS delivery is intentionally deferred to future scope.
router.post('/:orderId/invoice-link', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  try {
    const order = await Order.findOne({ _id: req.params.orderId, user: req.user._id });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const token = jwt.sign(
      { purpose: 'order-invoice', orderId: order._id.toString(), userId: req.user._id.toString() },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );
    const base = (process.env.BACKEND_PUBLIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '').replace(/\/$/, '');
    const backendBase = base.startsWith('http') ? base : (base ? `https://${base}` : `${req.protocol}://${req.get('host')}`);
    const invoiceUrl = `${backendBase}/api/orders/invoice/${order._id}/${token}`;
    res.json({ invoiceUrl, message: 'Secure invoice link generated. Open it to print or save your invoice as a PDF.' });
  } catch (error) {
    console.error('Invoice link error:', error.message);
    res.status(500).json({ error: 'Could not generate invoice link.' });
  }
});

// Update order status — seller-only. Buyers must use the dedicated cancel route.
router.patch('/:orderId/status', async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['confirmed', 'shipped', 'delivered'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid order status transition' });
    }

    if (req.userRole !== 'seller') {
      logSecurityEvent({ event: SECURITY_EVENT.ACCESS_DENIED, level: LOG_LEVEL.WARN, req,
        userId: req.user?._id?.toString(), role: req.userRole,
        message: 'Buyer attempted seller-only order status update' });
      return res.status(403).json({ error: 'Only the seller can update order fulfilment status.' });
    }

    const order = await Order.findById(req.params.orderId).populate('items.product');
    if (!order) return res.status(404).json({ error: 'Order not found' });

    // An order may contain products from multiple sellers. A seller can update
    // its status only when every item belongs to that seller; otherwise the
    // order-level transition could alter another seller's fulfilment state.
    const ownsEntireOrder = order.items.length > 0 && order.items.every((item) =>
      item.product && item.product.seller?.toString() === req.user._id.toString()
    );
    if (!ownsEntireOrder) {
      logSecurityEvent({ event: SECURITY_EVENT.ACCESS_DENIED, level: LOG_LEVEL.WARN, req,
        userId: req.user._id.toString(), role: 'seller',
        message: 'Seller attempted to update an order containing products they do not own',
        meta: { orderId: req.params.orderId } });
      return res.status(403).json({ error: 'You are not authorised to update this order.' });
    }

    const allowedTransitions = {
      pending: ['confirmed'],
      confirmed: ['shipped'],
      shipped: ['delivered'],
      delivered: [],
      cancelled: [],
    };
    if (!allowedTransitions[order.status]?.includes(status)) {
      return res.status(409).json({ error: `Cannot change order status from ${order.status} to ${status}.` });
    }

    const previousStatus = order.status;
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: previousStatus },
      { $set: { status, ...(status === 'delivered' ? { deliveredAt: new Date() } : {}) } },
      { new: true }
    ).populate('items.product');
    if (!updated) return res.status(409).json({ error: 'Order status changed. Refresh and try again.' });

    logSecurityEvent({ event: 'ORDER_STATUS_UPDATED', level: LOG_LEVEL.INFO, req,
      userId: req.user._id.toString(), role: 'seller', message: 'Seller updated order fulfilment status',
      meta: { orderId: req.params.orderId, previousStatus, newStatus: status } });
    res.json(updated);
  } catch (err) {
    console.error('Update order status error:', err.message);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

// Cancellation and inventory restoration are one transaction. The status
// predicate plus transaction makes stock restoration exactly-once.
router.patch('/:orderId/cancel', async (req, res) => {
  if (req.userRole !== 'user') return res.status(403).json({ error: 'Customer account required.' });
  const session = await mongoose.startSession();
  let changedProductIds = [];
  try {
    await session.withTransaction(async () => {
      const existing = await Order.findOne({ _id: req.params.orderId, user: req.user._id }).session(session);
      if (!existing) { const error = new Error('Order not found'); error.status = 404; throw error; }
      if (!['pending', 'confirmed'].includes(existing.status)) {
        const error = new Error(existing.status === 'cancelled' ? 'Order is already cancelled' : 'This order can no longer be cancelled after dispatch.');
        error.status = existing.status === 'cancelled' ? 409 : 400;
        throw error;
      }

      const updated = await Order.findOneAndUpdate(
        { _id: existing._id, user: req.user._id, status: existing.status },
        { $set: { status: 'cancelled' } },
        { new: true, session }
      );
      if (!updated) { const error = new Error('Order status changed. Refresh and try again.'); error.status = 409; throw error; }

      for (const item of existing.items) {
        const restored = await Product.updateOne(
          { _id: item.product },
          { $inc: { stock: item.quantity } },
          { session }
        );
        if (restored.matchedCount) changedProductIds.push(item.product);
      }
    });
    await invalidateProductCaches(changedProductIds);
    const populatedOrder = await Order.findById(req.params.orderId).populate('items.product');
    res.json(populatedOrder);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('Cancel order failed:', err.message);
    res.status(status).json({ error: status >= 500 ? 'Failed to cancel order.' : err.message });
  } finally {
    await session.endSession();
  }
});

export default router;