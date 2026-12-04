// routes/search.js
import express from 'express';
import Product from '../models/Product.js';
import { cacheUtil } from '../config/redis.js';
import { authMiddleware } from '../middleware/auth.js';

const router = express.Router();

// Optional auth middleware for tracking searches
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const jwt = (await import('jsonwebtoken')).default;
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      
      if (decoded.role === 'user') {
        const User = (await import('../models/User.js')).default;
        req.user = await User.findById(decoded.id);
      } else if (decoded.role === 'seller') {
        const Seller = (await import('../models/Seller.js')).default;
        req.user = await Seller.findById(decoded.id);
      }
    }
  } catch (err) {
    // Ignore auth errors, continue as guest
  }
  next();
};

/**
 * Search products with Redis caching and tracking
 * GET /api/search?q=searchterm
 */
router.get('/', optionalAuth, async (req, res) => {
  try {
    if (typeof req.query.q !== 'string' || !req.query.q.trim()) {
      return res.status(400).json({ error: 'Search query is required' });
    }
    const searchQuery = req.query.q.trim().slice(0, 80);
    const page = Math.min(10000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.min(48, Math.max(1, Number.parseInt(req.query.limit, 10) || 24));
    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 60) : '';
    const cacheKey = `search:${searchQuery.toLowerCase()}:${category.toLowerCase()}:${page}:${limit}`;
    const cachedResults = await cacheUtil.get(cacheKey);
    if (cachedResults) return res.json(cachedResults);

    if (req.user?._id) await cacheUtil.addRecentSearch(req.user._id.toString(), searchQuery);
    const filter = {
      isActive: true,
      ...(category ? { category: { $regex: category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } : {}),
      $or: [
        { name: { $regex: escaped, $options: 'i' } },
        { description: { $regex: escaped, $options: 'i' } },
        { category: { $regex: escaped, $options: 'i' } },
      ],
    };
    const [products, total] = await Promise.all([
      Product.find(filter).select('name price description category brand image seller stock isActive createdAt')
        .populate('seller', 'name').sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);
    const result = { query: searchQuery, count: products.length, total, page, pages: Math.ceil(total / limit), products };
    await cacheUtil.set(cacheKey, result, 20);
    res.json(result);
  } catch (err) {
    console.error('Search error:', err.message);
    res.status(500).json({ error: 'Failed to search products' });
  }
});

/**
 * Get user's recent searches
 * GET /api/search/recent
 */
router.get('/recent', authMiddleware, async (req, res) => {
    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const recentSearches = await cacheUtil.getRecentSearches(req.user._id.toString());
        
        res.json({
            count: recentSearches.length,
            searches: recentSearches
        });
    } catch (err) {
        console.error('Get recent searches error:', err);
        res.status(500).json({ error: 'Failed to fetch recent searches' });
    }
});

/**
 * Clear user's recent searches
 * DELETE /api/search/recent
 */
router.delete('/recent', authMiddleware, async (req, res) => {
    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        await cacheUtil.clearRecentSearches(req.user._id.toString());
        
        res.json({ message: 'Recent searches cleared successfully' });
    } catch (err) {
        console.error('Clear recent searches error:', err);
        res.status(500).json({ error: 'Failed to clear recent searches' });
    }
});

/**
 * Get recently viewed products
 * GET /api/search/recently-viewed
 */
router.get('/recently-viewed', authMiddleware, async (req, res) => {
    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const limit = parseInt(req.query.limit) || 10;
        const recentlyViewed = await cacheUtil.getRecentlyViewed(req.user._id.toString(), limit);
        
        res.json({
            count: recentlyViewed.length,
            products: recentlyViewed
        });
    } catch (err) {
        console.error('Get recently viewed error:', err);
        res.status(500).json({ error: 'Failed to fetch recently viewed products' });
    }
});

export default router;
