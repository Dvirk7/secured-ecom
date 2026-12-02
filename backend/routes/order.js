import express from 'express';
import jwt from 'jsonwebtoken';
import Order from '../models/Order.js';
import Cart from '../models/Cart.js';
import authMiddleware from '../middleware/auth.js';
import { cacheUtil } from '../config/redis.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();

const calculateShipping = (subtotal) => subtotal > 500 ? 0 : 50;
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

// Create new order from cart (form submission)
router.post('/order', async (req, res) => {
  try {
    // Get user's cart
    const cart = await Cart.findOne({ user: req.user._id }).populate('items.product');
    
    if (!cart || cart.items.length === 0) {
      return res.redirect('/cart-view?error=empty');
    }
    
    // Check stock availability
    for (const item of cart.items) {
      if (!item.product) {
        return res.redirect('/cart-view?error=product_not_found');
      }
      if (item.product.stock < item.quantity) {
        return res.redirect(`/cart-view?error=insufficient_stock&product=${item.product.name}`);
      }
    }
    
    // Calculate total
    let total = 0;
    const orderItems = cart.items.map(item => {
      const itemTotal = item.product.price * item.quantity;
      total += itemTotal;
      return {
        product: item.product._id,
        quantity: item.quantity,
        price: item.product.price
      };
    });
    
    // Create order
    const order = new Order({
      user: req.user._id,
      items: orderItems,
      subtotal: money(total),
      shippingFee: calculateShipping(total),
      totalPrice: money(total + calculateShipping(total)),
      paymentMethod: 'Cash on Delivery',
      shippingAddress: req.user.address || 'No address provided',
      status: 'pending'
    });
    
    await order.save();
    
    // Decrement stock for each product
    const Product = (await import('../models/Product.js')).default;
    for (const item of cart.items) {
      await Product.findByIdAndUpdate(
        item.product._id,
        { $inc: { stock: -item.quantity } }
      );
      // Invalidate product detail cache for both API and frontend routes
      cacheUtil.del(`cache:/products/${item.product._id}`).catch(() => {});
      cacheUtil.del(`cache:/api/products/${item.product._id}`).catch(() => {});
    }
    
    // Clear cart after successful order
    cart.items = [];
    await cart.save();
    
    res.redirect('/orders-view?success=order');
  } catch (err) {
    console.error('Place order error:', err.message);
    res.redirect('/cart-view?error=order');
  }
});

// Create new order from cart (API)
router.post('/', async (req, res) => {
  try {
    const { shippingAddress, paymentMethod } = req.body;
    
    // Get user's cart
    const cart = await Cart.findOne({ user: req.user._id }).populate('items.product');
    
    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ error: 'Cart is empty' });
    }
    
    // Check stock availability for all items
    for (const item of cart.items) {
      if (!item.product) {
        return res.status(400).json({ error: 'Product not found in cart' });
      }
      if (item.product.stock < item.quantity) {
        return res.status(400).json({ 
          error: `Insufficient stock for ${item.product.name}. Only ${item.product.stock} available.` 
        });
      }
    }
    
    // Calculate total and prepare order items
    let total = 0;
    const orderItems = cart.items.map(item => {
      const itemTotal = item.product.price * item.quantity;
      total += itemTotal;
      return {
        product: item.product._id,
        quantity: item.quantity,
        price: item.product.price
      };
    });
    
    // Create order
    const order = new Order({
      user: req.user._id,
      items: orderItems,
      subtotal: money(total),
      shippingFee: calculateShipping(total),
      totalPrice: money(total + calculateShipping(total)),
      paymentMethod: paymentMethod || 'Cash on Delivery',
      shippingAddress: shippingAddress || req.user.address || 'No address provided',
      status: 'pending'
    });
    
    await order.save();
    
    // Decrement stock for each product
    const Product = (await import('../models/Product.js')).default;
    for (const item of cart.items) {
      await Product.findByIdAndUpdate(
        item.product._id,
        { $inc: { stock: -item.quantity } }
      );
      // Invalidate product detail cache for both API and frontend routes
      cacheUtil.del(`cache:/products/${item.product._id}`).catch(() => {});
      cacheUtil.del(`cache:/api/products/${item.product._id}`).catch(() => {});
    }
    
    // Clear cart after successful order
    cart.items = [];
    await cart.save();
    
    // Return populated order
    const populatedOrder = await Order.findById(order._id).populate('items.product');
    res.status(201).json(populatedOrder);
  } catch (err) {
    console.error('Create order error:', err);
    res.status(500).json({ error: 'Failed to create order', details: err.message });
  }
});

// Create a signed invoice link and optionally send it through configured Twilio SMS.
router.post('/:orderId/invoice-link', async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.orderId, user: req.user._id }).populate('user', 'phone name');
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const token = jwt.sign({ purpose: 'order-invoice', orderId: order._id.toString(), userId: req.user._id.toString() }, process.env.JWT_SECRET, { expiresIn: '30d' });
    const base = (process.env.BACKEND_PUBLIC_URL || process.env.RAILWAY_PUBLIC_DOMAIN || '').replace(/\/$/, '');
    const backendBase = base.startsWith('http') ? base : (base ? `https://${base}` : `${req.protocol}://${req.get('host')}`);
    const invoiceUrl = `${backendBase}/api/orders/invoice/${order._id}/${token}`;
    const phone = String(order.user?.phone || req.user.phone || '').replace(/[^0-9+]/g, '');
    let smsSent = false;
    if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_FROM || process.env.TWILIO_MESSAGING_SERVICE_SID) && phone) {
      const to = phone.startsWith('+') ? phone : (phone.length === 10 ? `+91${phone}` : `+${phone}`);
      const params = new URLSearchParams({ To: to, Body: `Your SecureCommerce order invoice (${order._id.toString().slice(-8)}) is ready: ${invoiceUrl}` });
      if (process.env.TWILIO_MESSAGING_SERVICE_SID) params.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
      else params.set('From', process.env.TWILIO_FROM);
      const auth = Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
      const smsResponse = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: params });
      if (!smsResponse.ok) { const detail = await smsResponse.text(); console.error('Invoice SMS provider error:', detail.slice(0, 500)); return res.status(502).json({ error: 'Invoice created, but SMS delivery failed. You can still open the invoice link.', invoiceUrl }); }
      smsSent = true;
    }
    res.json({ invoiceUrl, smsSent, message: smsSent ? 'Invoice link sent by SMS.' : 'Invoice link generated. Configure Twilio credentials in Railway to enable SMS delivery.' });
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
    order.status = status;
    if (status === 'delivered') order.deliveredAt = new Date();
    await order.save();

    logSecurityEvent({ event: 'ORDER_STATUS_UPDATED', level: LOG_LEVEL.INFO, req,
      userId: req.user._id.toString(), role: 'seller', message: 'Seller updated order fulfilment status',
      meta: { orderId: req.params.orderId, previousStatus, newStatus: status } });
    res.json(order);
  } catch (err) {
    console.error('Update order status error:', err.message);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

// Cancel order
router.patch('/:orderId/cancel', async (req, res) => {
  try {
    const order = await Order.findOne({ 
      _id: req.params.orderId, 
      user: req.user._id 
    }).populate('items.product');
    
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    if (order.status === 'delivered') {
      return res.status(400).json({ error: 'Cannot cancel delivered order' });
    }
    
    if (order.status === 'cancelled') {
      return res.status(400).json({ error: 'Order is already cancelled' });
    }
    
    // Restore stock for cancelled orders
    const Product = (await import('../models/Product.js')).default;
    for (const item of order.items) {
      await Product.findByIdAndUpdate(
        item.product._id,
        { $inc: { stock: item.quantity } }
      );
    }
    
    order.status = 'cancelled';
    await order.save();
    
    const populatedOrder = await Order.findById(order._id).populate('items.product');
    res.json(populatedOrder);
  } catch (err) {
    console.error('Cancel order error:', err);
    res.status(500).json({ error: 'Failed to cancel order' });
  }
});

export default router;