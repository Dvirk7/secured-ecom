import express from 'express';
import Product from '../models/Product.js';
import { validateProduct, handleValidationErrors } from '../middleware/validation.js';
import { cacheUtil } from '../config/redis.js';
import { authMiddleware } from '../middleware/auth.js';
import { logSecurityEvent, LOG_LEVEL } from '../middleware/securityLogger.js';

const router = express.Router();

// Paginated product catalogue. Stock is deliberately read from MongoDB rather
// than a long-lived Redis cache so a checkout/cancellation is reflected promptly.
router.get('/', async (req, res) => {
  try {
    const page = Math.min(10000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.min(48, Math.max(1, Number.parseInt(req.query.limit, 10) || 24));
    const query = { isActive: true };
    if (typeof req.query.category === 'string' && req.query.category.trim()) {
      const category = req.query.category.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.category = new RegExp(category, 'i');
    }
    const [products, total] = await Promise.all([
      Product.find(query).select('name price description category brand image seller stock isActive createdAt')
        .populate('seller', 'name').sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(query),
    ]);
    res.set('X-Total-Count', String(total));
    res.set('X-Page', String(page));
    res.set('X-Page-Size', String(limit));
    res.set('X-Total-Pages', String(Math.ceil(total / limit)));
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Fixed optionalAuth: reads from Authorization header (Bearer), not cookies.
// The original read from req.cookies.token which was never set — so recently-
// viewed product tracking never worked for any user.
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const jwt = (await import('jsonwebtoken')).default;
      const JWT_SECRET = process.env.JWT_SECRET;
      const decoded = jwt.verify(token, JWT_SECRET);
      if (decoded.role === 'user') {
        const User = (await import('../models/User.js')).default;
        req.user = await User.findById(decoded.id);
      } else if (decoded.role === 'seller') {
        const Seller = (await import('../models/Seller.js')).default;
        req.user = await Seller.findById(decoded.id);
      }
    }
  } catch (err) {
    // Ignore auth errors, continue as unauthenticated guest
  }
  next();
};

// Get product by ID (with caching - 10 minutes TTL) + Track recently viewed
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const product = await Product.findById(req.params.id).populate('seller', 'name');
    if (!product || !product.isActive) {
      return res.status(404).json({ error: 'Product not found' });
    }
    
    // Track recently viewed products (if user is authenticated)
    if (req.user && req.user._id) {
      const productData = {
        _id: product._id,
        name: product.name,
        price: product.price,
        image: product.image,
        category: product.category
      };
      await cacheUtil.addRecentlyViewed(req.user._id.toString(), productData);
    }
    
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// Create a new product (API endpoint for sellers) - protected
router.post('/', authMiddleware, validateProduct, handleValidationErrors, async (req, res) => {
  
  try {
    if (req.userRole !== 'seller') {
      return res.status(403).json({ error: 'Access denied. Only sellers can add products.' });
    }
    
    const { name, price, description, category, stock, image } = req.body;
    
    // Validate required fields
    if (!name || !price || !description || !category || stock === undefined) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    
    const product = new Product({
      name,
      price: parseFloat(price),
      description,
      category,
      stock: parseInt(stock),
      image: image || '',
      seller: req.user._id,
    });
    
    await product.save();
    logSecurityEvent({ event: 'SELLER_PRODUCT_CREATED', level: LOG_LEVEL.INFO, req, userId: req.user._id.toString(), role: 'seller', message: 'Seller created a product', meta: { productId: product._id.toString() } });
    
    await Promise.all([cacheUtil.delPattern('cache:/api/products*'), cacheUtil.delPattern('search:*')]);
    
    res.status(201).json({ message: 'Product added successfully', product });
  } catch (err) {
    console.error('Add product failed:', err.message);
    res.status(500).json({ error: 'Failed to add product' });
  }
});

// Update existing product (seller only)
router.put('/:id', authMiddleware, validateProduct, handleValidationErrors, async (req, res) => {
  try {
    if (req.userRole !== 'seller') {
      return res.status(403).json({ error: 'Access denied. Only sellers can update products.' });
    }

    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    if (String(product.seller) !== String(req.user._id)) {
      return res.status(403).json({ error: 'Access denied. You can only edit your own products.' });
    }

    const { name, price, description, category, stock, image } = req.body;
    product.name = name || product.name;
    product.price = typeof price !== 'undefined' ? parseFloat(price) : product.price;
    product.description = description || product.description;
    product.category = category || product.category;
    product.stock = typeof stock !== 'undefined' ? parseInt(stock) : product.stock;
    product.image = image || product.image;

    await product.save();
    await Promise.all([
      cacheUtil.delPattern('cache:/api/products*'),
      cacheUtil.delPattern('cache:/products*'),
      cacheUtil.delPattern('search:*'),
    ]);
    logSecurityEvent({ event: 'SELLER_PRODUCT_UPDATED', level: LOG_LEVEL.INFO, req, userId: req.user._id.toString(), role: 'seller', message: 'Seller updated a product', meta: { productId: product._id.toString() } });
    res.json({ message: 'Product updated successfully', product });
  } catch (err) {
    console.error('Update product error:', err.message);
    res.status(500).json({ error: 'Failed to update product' });
  }
});



// Seller-only soft delete preserves product references in historical orders.
router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    if (req.userRole !== 'seller') return res.status(403).json({ error: 'Only sellers can remove products.' });
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found.' });
    if (String(product.seller) !== String(req.user._id)) return res.status(403).json({ error: 'You can remove only your own products.' });
    product.isActive = false;
    await product.save();
    await Promise.all([cacheUtil.delPattern('cache:/api/products*'), cacheUtil.delPattern('search:*')]);
    logSecurityEvent({ event: 'SELLER_PRODUCT_ARCHIVED', level: LOG_LEVEL.INFO, req, userId: req.user._id.toString(), role: 'seller', message: 'Seller removed a product from the active catalogue', meta: { productId: product._id.toString() } });
    res.json({ message: 'Product removed from the catalogue.' });
  } catch (err) {
    console.error('Product archive failed:', err.message);
    res.status(500).json({ error: 'Failed to remove product.' });
  }
});

export default router;