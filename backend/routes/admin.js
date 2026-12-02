import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import Admin from '../models/Admin.js';
import User from '../models/User.js';
import Seller from '../models/Seller.js';
import SecurityEvent from '../models/SecurityEvent.js';
import { bruteForceProtect } from '../middleware/bruteForce.js';
import { isTokenBlacklisted } from '../services/tokenBlacklist.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET;

// Stricter brute-force for admin: 3 attempts, 1-hour lockout
const adminLoginProtection = bruteForceProtect({
  maxAttempts: 15,
  windowSeconds: 15 * 60,
  lockoutSeconds: 60 * 60,
  getAccountKey: (req) => req.body?.email,
});

// verifyAdmin: checks token validity + blacklist + role + account status
const verifyAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      logSecurityEvent({ event: SECURITY_EVENT.ACCESS_DENIED, level: LOG_LEVEL.WARN, req,
        message: 'Admin route accessed without token' });
      return res.status(401).json({ error: 'Authentication failed. No token provided.' });
    }
    const token = authHeader.split(' ')[1];
    let decoded;
    try { decoded = jwt.verify(token, JWT_SECRET); }
    catch (err) {
      logSecurityEvent({ event: SECURITY_EVENT.TOKEN_INVALID, level: LOG_LEVEL.WARN, req,
        message: 'Admin token invalid: ' + err.message });
      return res.status(401).json({ error: 'Authentication failed. Invalid token.' });
    }
    if (decoded.role !== 'admin') {
      logSecurityEvent({ event: SECURITY_EVENT.PRIVILEGE_ESCALATION_ATTEMPT, level: LOG_LEVEL.CRITICAL,
        req, userId: decoded.id, role: decoded.role, message: 'Non-admin token on admin route' });
      return res.status(403).json({ error: 'Access denied. Admin privileges required.' });
    }
    if (decoded.jti && await isTokenBlacklisted(decoded.jti)) {
      logSecurityEvent({ event: SECURITY_EVENT.TOKEN_BLACKLISTED, level: LOG_LEVEL.WARN, req,
        userId: decoded.id, message: 'Revoked admin token used' });
      return res.status(401).json({ error: 'Token has been revoked.' });
    }
    const admin = await Admin.findById(decoded.id);
    if (!admin || !admin.isActive) {
      return res.status(403).json({ error: 'Admin account not found or inactive.' });
    }
    req.admin = admin; req.token = token; req.tokenDecoded = decoded;
    next();
  } catch (error) {
    logSecurityEvent({ event: SECURITY_EVENT.TOKEN_INVALID, level: LOG_LEVEL.CRITICAL, req,
      message: 'Admin auth unexpected error: ' + error.message });
    res.status(401).json({ error: 'Authentication failed.' });
  }
};

// Admin Login — brute-force protected + timing-attack safe
router.post('/login', adminLoginProtection, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const admin = await Admin.findOne({ email });
    const dummyHash = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';
    const isMatch = admin ? await admin.matchPassword(password) : await bcrypt.compare(password, dummyHash);
    if (!admin || !admin.isActive || !isMatch) {
      await req.recordFailedAttempt();
      logSecurityEvent({ event: SECURITY_EVENT.LOGIN_FAILURE, level: LOG_LEVEL.CRITICAL, req,
        message: 'Admin login failure', meta: { email } });
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    await req.clearLoginAttempts();
    const token = jwt.sign(
      { id: admin._id, role: 'admin', jti: crypto.randomUUID() },
      JWT_SECRET,
      { expiresIn: '7d' }
    );
    logSecurityEvent({ event: SECURITY_EVENT.ADMIN_LOGIN, level: LOG_LEVEL.INFO, req,
      userId: admin._id.toString(), role: 'admin', message: 'Admin login successful' });
    
    res.json({
      message: 'Admin logged in successfully',
      token,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        permissions: admin.permissions
      }
    });
  } catch (err) {
    console.error('Admin login error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin Registration (protected - requires existing admin)
router.post('/register', verifyAdmin, async (req, res) => {
  try {
    // Only superadmin can create new admins
    if (req.admin.role !== 'superadmin') {
      return res.status(403).json({ error: 'Only superadmin can create new admin accounts' });
    }
    
    const { name, email, password, role, permissions } = req.body;
    
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }
    
    const existingAdmin = await Admin.findOne({ email });
    if (existingAdmin) {
      return res.status(400).json({ error: 'Email already in use' });
    }
    
    const admin = new Admin({ 
      name, 
      email, 
      password,
      role: role || 'admin',
      permissions: permissions || {}
    });
    await admin.save();
    
    res.status(201).json({
      message: 'Admin registered successfully',
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        permissions: admin.permissions
      }
    });
  } catch (err) {
    console.error('Admin registration error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get all users (with pagination)
router.get('/users', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canManageUsers) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    
    const users = await User.find()
      .select('-password')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    
    const total = await User.countDocuments();
    
    res.json({
      users,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (err) {
    console.error('Get users error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get all sellers (with pagination)
router.get('/sellers', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canManageSellers) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    
    const sellers = await Seller.find()
      .select('-password')
      .populate('products', 'name price')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    
    const total = await Seller.countDocuments();
    
    res.json({
      sellers,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (err) {
    console.error('Get sellers error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reset User Password
router.post('/users/:userId/reset-password', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canResetPasswords) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const { userId } = req.params;
    const { newPassword } = req.body;
    
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }
    
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    user.password = newPassword;
    await user.save();
    
    res.json({ 
      message: 'User password reset successfully',
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone
      }
    });
  } catch (err) {
    console.error('Reset user password error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reset Seller Password
router.post('/sellers/:sellerId/reset-password', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canResetPasswords) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const { sellerId } = req.params;
    const { newPassword } = req.body;
    
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }
    
    const seller = await Seller.findById(sellerId);
    if (!seller) {
      return res.status(404).json({ error: 'Seller not found' });
    }
    
    seller.password = newPassword;
    await seller.save();
    
    res.json({ 
      message: 'Seller password reset successfully',
      seller: {
        id: seller._id,
        name: seller.name,
        email: seller.email
      }
    });
  } catch (err) {
    console.error('Reset seller password error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Toggle user active status
router.patch('/users/:userId/toggle-status', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canManageUsers) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Add isActive field if it doesn't exist
    if (user.isActive === undefined) {
      user.isActive = true;
    }
    user.isActive = !user.isActive;
    await user.save();
    
    res.json({ 
      message: `User ${user.isActive ? 'activated' : 'deactivated'} successfully`,
      user: {
        id: user._id,
        name: user.name,
        isActive: user.isActive
      }
    });
  } catch (err) {
    console.error('Toggle user status error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Toggle seller active status
router.patch('/sellers/:sellerId/toggle-status', verifyAdmin, async (req, res) => {
  try {
    if (!req.admin.permissions.canManageSellers) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    
    const seller = await Seller.findById(req.params.sellerId);
    if (!seller) {
      return res.status(404).json({ error: 'Seller not found' });
    }
    
    seller.isActive = !seller.isActive;
    await seller.save();
    
    res.json({ 
      message: `Seller ${seller.isActive ? 'activated' : 'deactivated'} successfully`,
      seller: {
        id: seller._id,
        name: seller.name,
        isActive: seller.isActive
      }
    });
  } catch (err) {
    console.error('Toggle seller status error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get admin profile
router.get('/profile', verifyAdmin, async (req, res) => {
  try {
    res.json({
      admin: {
        id: req.admin._id,
        name: req.admin.name,
        email: req.admin.email,
        role: req.admin.role,
        permissions: req.admin.permissions
      }
    });
  } catch (err) {
    console.error('Get admin profile error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get dashboard statistics
router.get('/stats', verifyAdmin, async (req, res) => {
  try {
    const [usersCount, sellersCount, activeUsers, activeSellers] = await Promise.all([
      User.countDocuments(),
      Seller.countDocuments(),
      User.countDocuments({ isActive: { $ne: false } }),
      Seller.countDocuments({ isActive: true })
    ]);
    
    res.json({
      stats: {
        totalUsers: usersCount,
        totalSellers: sellersCount,
        activeUsers,
        activeSellers,
        inactiveUsers: usersCount - activeUsers,
        inactiveSellers: sellersCount - activeSellers
      }
    });
  } catch (err) {
    console.error('Get stats error:', err);
    res.status(500).json({ error: err.message });
  }
});


// Application Security Centre — admin-only security event visibility.
// Limits and filters are allow-listed to prevent expensive or arbitrary queries.
router.get('/security/summary', verifyAdmin, async (req, res) => {
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [total24h, critical24h, warnings24h, failedLogins24h, blocked24h, recentEvents, topIps] = await Promise.all([
      SecurityEvent.countDocuments({ timestamp: { $gte: since } }),
      SecurityEvent.countDocuments({ timestamp: { $gte: since }, level: 'CRITICAL' }),
      SecurityEvent.countDocuments({ timestamp: { $gte: since }, level: 'WARN' }),
      SecurityEvent.countDocuments({ timestamp: { $gte: since }, event: 'AUTH_LOGIN_FAILURE' }),
      SecurityEvent.countDocuments({ timestamp: { $gte: since }, event: 'BRUTE_FORCE_BLOCKED' }),
      SecurityEvent.find().sort({ timestamp: -1 }).limit(8).select('-__v').lean(),
      SecurityEvent.aggregate([
        { $match: { timestamp: { $gte: since }, ip: { $nin: [null, '', 'unknown'] } } },
        { $group: { _id: '$ip', events: { $sum: 1 }, critical: { $sum: { $cond: [{ $eq: ['$level', 'CRITICAL'] }, 1, 0] } } } },
        { $sort: { events: -1 } }, { $limit: 5 },
      ]),
    ]);
    res.json({
      window: '24h',
      summary: { total24h, critical24h, warnings24h, failedLogins24h, blocked24h },
      recentEvents,
      topIps: topIps.map((item) => ({ ip: item._id, events: item.events, critical: item.critical })),
    });
  } catch (err) {
    console.error('Security summary error:', err.message);
    res.status(500).json({ error: 'Unable to load security summary.' });
  }
});

router.get('/security/events', verifyAdmin, async (req, res) => {
  try {
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 100;
    const filter = {};
    if (['INFO', 'WARN', 'CRITICAL'].includes(req.query.level)) filter.level = req.query.level;
    if (typeof req.query.event === 'string' && /^[A-Z0-9_]{2,64}$/.test(req.query.event)) filter.event = req.query.event;
    const events = await SecurityEvent.find(filter).sort({ timestamp: -1 }).limit(limit).lean();
    res.json({ events, count: events.length });
  } catch (err) {
    console.error('Security events error:', err.message);
    res.status(500).json({ error: 'Unable to load security events.' });
  }
});

export default router;
