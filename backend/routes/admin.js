import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { isIP } from 'node:net';
import mongoose from 'mongoose';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import redisClient from '../config/redis.js';
import IpBlock from '../models/IpBlock.js';
import { invalidateIpBlockCache, normalizeIp } from '../middleware/ipBlocklist.js';
import Admin from '../models/Admin.js';
import User from '../models/User.js';
import Seller from '../models/Seller.js';
import SecurityEvent from '../models/SecurityEvent.js';
import { bruteForceProtect } from '../middleware/bruteForce.js';
import { isTokenBlacklisted } from '../services/tokenBlacklist.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();
const adminRouteDir = path.dirname(fileURLToPath(import.meta.url));
const auditLogDir = path.resolve(adminRouteDir, '../logs');
const JWT_SECRET = process.env.JWT_SECRET;

// Stricter brute-force for admin: 15 attempts per 15 minutes, 1-hour lockout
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
    const admin = await Admin.findById(decoded.id).select('+currentSessionId');
    if (!admin || !admin.isActive) {
      return res.status(403).json({ error: 'Admin account not found or inactive.' });
    }
    if (!decoded.jti || admin.currentSessionId !== decoded.jti) {
      return res.status(401).json({ error: 'Admin session expired or was replaced. Please sign in again.' });
    }
    req.admin = admin; req.token = token; req.tokenDecoded = decoded;
    next();
  } catch (error) {
    logSecurityEvent({ event: SECURITY_EVENT.TOKEN_INVALID, level: LOG_LEVEL.CRITICAL, req,
      message: 'Admin auth unexpected error: ' + error.message });
    res.status(401).json({ error: 'Authentication failed.' });
  }
};

const requireSecurityPermission = (req, res, next) => {
  if (req.admin?.permissions?.canViewReports === false) return res.status(403).json({ error: 'Security monitoring permission required.' });
  next();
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
    const sessionId = crypto.randomUUID();
    await Admin.findByIdAndUpdate(admin._id, { $set: { currentSessionId: sessionId } });
    const token = jwt.sign(
      { id: admin._id, role: 'admin', jti: sessionId },
      JWT_SECRET,
      { expiresIn: '2h' }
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

// Admin logout revokes the current token and clears the account's active session.
router.post('/logout', verifyAdmin, async (req, res) => {
  try {
    const revoked = await blacklistToken(req.token);
    if (!revoked) return res.status(503).json({ error: 'Session revocation is temporarily unavailable. Please retry logout.' });
    await Admin.updateOne({ _id: req.admin._id, currentSessionId: req.tokenDecoded.jti }, { $set: { currentSessionId: null } });
    logSecurityEvent({ event: SECURITY_EVENT.LOGOUT, level: LOG_LEVEL.INFO, req,
      userId: req.admin._id.toString(), role: 'admin', message: 'Administrator logged out and session revoked' });
    res.json({ message: 'Admin logged out successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Admin logout failed.' });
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
    if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters and include upper, lower and numeric characters.' });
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
    logSecurityEvent({ event: 'ADMIN_ACCOUNT_CREATED', level: LOG_LEVEL.INFO, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator created an admin account', meta: { targetAdminId: admin._id.toString() } });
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
    
    const page = Math.min(100000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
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
    
    const page = Math.min(100000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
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
    
    if (!newPassword || newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters and include upper, lower and numeric characters.' });
    }
    
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    user.password = newPassword;
    await user.save();
    logSecurityEvent({ event: 'ADMIN_USER_PASSWORD_RESET', level: LOG_LEVEL.WARN, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator reset a customer password', meta: { targetUserId: user._id.toString() } });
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
    
    if (!newPassword || newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters and include upper, lower and numeric characters.' });
    }
    
    const seller = await Seller.findById(sellerId);
    if (!seller) {
      return res.status(404).json({ error: 'Seller not found' });
    }
    
    seller.password = newPassword;
    await seller.save();
    logSecurityEvent({ event: 'ADMIN_SELLER_PASSWORD_RESET', level: LOG_LEVEL.WARN, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator reset a seller password', meta: { targetSellerId: seller._id.toString() } });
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
    logSecurityEvent({ event: 'ADMIN_USER_STATUS_CHANGED', level: LOG_LEVEL.INFO, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator changed a customer account status', meta: { targetUserId: user._id.toString(), isActive: user.isActive } });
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
    logSecurityEvent({ event: 'ADMIN_SELLER_STATUS_CHANGED', level: LOG_LEVEL.INFO, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator changed a seller account status', meta: { targetSellerId: seller._id.toString(), isActive: seller.isActive } });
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
router.get('/security/summary', verifyAdmin, requireSecurityPermission, async (req, res) => {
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
        { $group: {
          _id: '$ip', events: { $sum: 1 },
          critical: { $sum: { $cond: [{ $eq: ['$level', 'CRITICAL'] }, 1, 0] } },
          failedLogins: { $sum: { $cond: [{ $eq: ['$event', 'AUTH_LOGIN_FAILURE'] }, 1, 0] } },
          bruteForce: { $sum: { $cond: [{ $eq: ['$event', 'BRUTE_FORCE_BLOCKED'] }, 1, 0] } },
          rateLimits: { $sum: { $cond: [{ $eq: ['$event', 'RATE_LIMIT_HIT'] }, 1, 0] } },
          accessDenied: { $sum: { $cond: [{ $eq: ['$event', 'AUTHZ_ACCESS_DENIED'] }, 1, 0] } },
        } },
        { $sort: { events: -1 } }, { $limit: 5 },
      ]),
    ]);
    res.json({
      window: '24h',
      summary: { total24h, critical24h, warnings24h, failedLogins24h, blocked24h },
      recentEvents: recentEvents.map((event) => ({ ...event, ip: normalizeIp(event.ip) || event.ip })),
      topIps: topIps.map((item) => { const riskScore = Math.min(100, item.failedLogins * 8 + item.bruteForce * 30 + Math.min(item.rateLimits, 2) * 5 + item.accessDenied * 10 + item.critical * 4); return { ip: normalizeIp(item._id) || item._id, events: item.events, critical: item.critical, failedLogins: item.failedLogins, bruteForce: item.bruteForce, rateLimits: item.rateLimits, accessDenied: item.accessDenied, riskScore, reputation: riskScore >= 70 ? 'high' : riskScore >= 35 ? 'medium' : 'low' }; }),
    });
  } catch (err) {
    console.error('Security summary error:', err.message);
    res.status(500).json({ error: 'Unable to load security summary.' });
  }
});

router.get('/security/events', verifyAdmin, requireSecurityPermission, async (req, res) => {
  try {
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 200) : 100;
    const filter = {};
    if (['INFO', 'WARN', 'CRITICAL'].includes(req.query.level)) filter.level = req.query.level;
    if (typeof req.query.event === 'string' && /^[A-Z0-9_]{2,64}$/.test(req.query.event)) filter.event = req.query.event;
    const events = await SecurityEvent.find(filter).sort({ timestamp: -1 }).limit(limit).lean();
    res.json({ events: events.map((event) => ({ ...event, ip: normalizeIp(event.ip) || event.ip })), count: events.length });
  } catch (err) {
    console.error('Security events error:', err.message);
    res.status(500).json({ error: 'Unable to load security events.' });
  }
});



// Internal IP blocklist management — all endpoints are protected by verifyAdmin.
router.get('/security/blocklist', verifyAdmin, requireSecurityPermission, async (req, res) => {
  try {
    const entries = await IpBlock.find({}).sort({ createdAt: -1 }).limit(500).lean();
    const now = Date.now();
    res.json({ entries: entries.map((entry) => ({
      ...entry,
      ip: normalizeIp(entry.ip) || entry.ip,
      status: !entry.active ? 'revoked' : entry.expiresAt && new Date(entry.expiresAt).getTime() <= now ? 'expired' : 'active',
    })) });
  } catch (error) {
    res.status(500).json({ error: 'Unable to load the IP blocklist.' });
  }
});

router.post('/security/blocklist', verifyAdmin, requireSecurityPermission, async (req, res) => {
  try {
    const ip = normalizeIp(req.body?.ip);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : '';
    const durationHours = req.body?.durationHours === undefined ? null : Number(req.body.durationHours);
    if (!ip || !isIP(ip)) return res.status(400).json({ error: 'Enter a valid IPv4 or IPv6 address.' });
    if (ip === normalizeIp(req.clientIp)) return res.status(409).json({ error: 'Safety lock: you cannot block the IP address currently managing this session. Use a separate test network to verify blocking.' });
    if (!reason) return res.status(400).json({ error: 'A reason is required.' });
    if (durationHours !== null && (!Number.isFinite(durationHours) || durationHours < 1 || durationHours > 8760)) {
      return res.status(400).json({ error: 'Duration must be between 1 and 8760 hours, or left blank for no expiry.' });
    }
    const expiresAt = durationHours ? new Date(Date.now() + durationHours * 60 * 60 * 1000) : null;
    const entry = await IpBlock.findOneAndUpdate(
      { ip },
      { $set: { ip, reason, source: 'manual', active: true, createdBy: req.admin._id.toString(), lastBlockedAt: new Date(), expiresAt, revokedAt: null, revokedBy: null, revokeReason: null } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    invalidateIpBlockCache(ip);
    logSecurityEvent({ event: SECURITY_EVENT.IP_BLOCKLIST_ADDED, level: LOG_LEVEL.WARN, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator added an IP to the internal blocklist', meta: { ip, blockId: entry._id.toString(), expiresAt } });
    res.status(201).json({ entry });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'This IP is already on the blocklist.' });
    res.status(500).json({ error: 'Unable to update the IP blocklist.' });
  }
});

router.delete('/security/blocklist/:id', verifyAdmin, requireSecurityPermission, async (req, res) => {
  try {
    const entry = await IpBlock.findByIdAndUpdate(req.params.id, { $set: { active: false, revokedAt: new Date(), revokedBy: req.admin._id.toString(), revokeReason: 'Revoked by administrator' } }, { new: true });
    if (!entry) return res.status(404).json({ error: 'Blocklist entry not found.' });
    invalidateIpBlockCache(entry.ip);
    logSecurityEvent({ event: SECURITY_EVENT.IP_BLOCKLIST_REMOVED, level: LOG_LEVEL.INFO, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator removed an IP from the internal blocklist', meta: { ip: entry.ip, blockId: entry._id.toString() } });
    res.json({ message: 'IP removed from the blocklist.' });
  } catch (error) {
    res.status(500).json({ error: 'Unable to remove the IP from the blocklist.' });
  }
});

// Operational status for the application and monitoring dependencies.
router.get('/security/health', verifyAdmin, requireSecurityPermission, async (req, res) => {
  const mongoState = mongoose.connection.readyState;
  const mongodb = mongoState === 1 ? 'connected' : mongoState === 2 ? 'connecting' : 'disconnected';
  const redis = redisClient.isReady ? 'connected' : 'disconnected';
  const eventPersistence = mongoState === 1 ? 'available' : 'degraded';
  let localAuditLog = 'unavailable';
  try { fs.accessSync(auditLogDir, fs.constants.W_OK); localAuditLog = 'available'; } catch { /* reported as degraded */ }
  const status = mongodb === 'connected' && redis === 'connected' && localAuditLog === 'available' ? 'healthy' : 'degraded';
  res.json({
    status,
    checkedAt: new Date().toISOString(),
    services: { api: 'running', mongodb, redis, securityEventPersistence: eventPersistence, localAuditLog, ipBlocklist: mongoState === 1 ? 'available' : 'degraded' },
    runtime: { uptimeSeconds: Math.floor(process.uptime()), node: process.version, memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024) },
  });
});

// CSV report export. Bound the query window and row count to avoid an expensive dump.
router.get('/security/report.csv', verifyAdmin, requireSecurityPermission, async (req, res) => {
  try {
    const end = req.query.to ? new Date(req.query.to) : new Date();
    const start = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end || end - start > 90 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ error: 'Choose a valid report window of up to 90 days.' });
    }
    const events = await SecurityEvent.find({ timestamp: { $gte: start, $lte: end } })
      .sort({ timestamp: -1 }).limit(10000).lean();
    const columns = ['timestamp', 'level', 'event', 'ip', 'method', 'path', 'role', 'requestId', 'message'];
    const cell = (value) => {
      let text = String(value ?? '').replace(/[\r\n]+/g, ' ');
      if (/^[\u0000-\u0020]*[=+@\-]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = [columns.join(','), ...events.map((event) => columns.map((key) => cell(key === 'ip' ? (normalizeIp(event.ip) || event.ip) : event[key])).join(','))].join('\r\n');
    logSecurityEvent({ event: SECURITY_EVENT.SECURITY_REPORT_EXPORTED, level: LOG_LEVEL.INFO, req, userId: req.admin._id.toString(), role: 'admin', message: 'Administrator exported a security event CSV report', meta: { rows: events.length, from: start.toISOString(), to: end.toISOString() } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="securecommerce-security-report.csv"');
    res.send(`\uFEFF${csv}`);
  } catch (error) {
    res.status(500).json({ error: 'Unable to export the security report.' });
  }
});

export default router;
