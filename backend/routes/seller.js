import express from 'express';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import authMiddleware from '../middleware/auth.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();

// Every seller route is role-gated server-side; frontend route guards are not security controls.
const requireSeller = (req, res, next) => {
  if (req.userRole !== 'seller') return res.status(403).json({ error: 'Seller access required.' });
  next();
};
router.use(authMiddleware, requireSeller);

// Return only active products in the seller's dashboard. Archived products remain
// in MongoDB to preserve historical order references, but are no longer manageable
// or visible as current listings.
router.get('/products', async (req, res) => {
  try {
    const products = await Product.find({ seller: req.user._id, isActive: true })
      .sort({ createdAt: -1 })
      .lean();
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Get orders for the seller's products. Include archived products here because
// old orders must remain visible after a listing is removed.
router.get('/orders', async (req, res) => {
  try {
    const products = await Product.find({ seller: req.user._id }).select('_id');
    const productIds = products.map(p => p._id);
    const candidates = await Order.find({ 'items.product': { $in: productIds } })
      .populate('user', 'name phone')
      .populate('items.product')
      .sort({ createdAt: -1 });
    const orders = candidates.filter((order) => order.items.length > 0 && order.items.every((item) =>
      item.product && item.product.seller?.toString() === req.user._id.toString()
    ));
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Update fulfilment status only when every order item belongs to this seller.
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
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: previousStatus },
      { $set: { status, ...(status === 'delivered' ? { deliveredAt: new Date() } : {}) } },
      { new: true }
    );
    if (!updated) return res.status(409).json({ error: 'Order status changed. Refresh and try again.' });

    logSecurityEvent({ event: SECURITY_EVENT.ORDER_STATUS_UPDATED, level: LOG_LEVEL.INFO, req,
      userId: req.user._id.toString(), role: 'seller', message: 'Seller updated order fulfilment status',
      meta: { orderId: req.params.orderId, previousStatus, newStatus: status } });

    const updatedOrder = await Order.findById(updated._id)
      .populate('user', 'name phone')
      .populate('items.product');
    res.json(updatedOrder);
  } catch (err) {
    console.error('Update order status error:', err.message);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

export default router;
