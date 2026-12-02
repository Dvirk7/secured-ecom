import express from 'express';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import authMiddleware from '../middleware/auth.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();

// Apply auth middleware to all seller routes
router.use(authMiddleware);

// Get products created by the logged-in seller
router.get('/products', async (req, res) => {
  try {
    const products = await Product.find({ seller: req.user._id });
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Get orders for the seller's products
router.get('/orders', async (req, res) => {
  try {
    const products = await Product.find({ seller: req.user._id });
    const productIds = products.map(p => p._id);
    const orders = await Order.find({ 'items.product': { $in: productIds } })
      .populate('user', 'name phone')
      .populate('items.product')
      .sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Update fulfilment status only when every order item belongs to this seller.
// The data model stores one status per order, so allowing one seller to update
// a mixed-seller order would modify another seller's fulfilment state too.
router.patch('/orders/:orderId/status', async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ['confirmed', 'shipped', 'delivered'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid order status transition' });
    }

    const order = await Order.findById(req.params.orderId).populate('items.product');
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const ownsEntireOrder = order.items.length > 0 && order.items.every((item) =>
      item.product && item.product.seller?.toString() === req.user._id.toString()
    );
    if (!ownsEntireOrder) {
      logSecurityEvent({ event: SECURITY_EVENT.ACCESS_DENIED, level: LOG_LEVEL.WARN, req,
        userId: req.user._id.toString(), role: 'seller',
        message: 'Seller attempted to update an order containing products they do not own',
        meta: { orderId: req.params.orderId } });
      return res.status(403).json({ error: 'You can update fulfilment only when all products in the order belong to you.' });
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

    logSecurityEvent({ event: SECURITY_EVENT.ORDER_STATUS_UPDATED, level: LOG_LEVEL.INFO, req,
      userId: req.user._id.toString(), role: 'seller', message: 'Seller updated order fulfilment status',
      meta: { orderId: req.params.orderId, previousStatus, newStatus: status } });

    const updatedOrder = await Order.findById(order._id)
      .populate('user', 'name phone')
      .populate('items.product');
    res.json(updatedOrder);
  } catch (err) {
    console.error('Update order status error:', err.message);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

export default router;