// routes/auth.js
// Authentication routes — fully hardened.
//
// Security controls applied here:
//   • Brute-force protection (IP + account sliding-window lockout via Redis)
//   • JWT tokens now include a unique JTI (JWT ID) so they can be revoked
//   • Logout blacklists the token so it cannot be reused after sign-out
//   • Stronger password validation (8+ chars, mixed requirements)
//   • Generic error messages on login failure (no username enumeration)
//   • All security events logged to the audit trail

import express from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User from '../models/User.js';
import Seller from '../models/Seller.js';
import {
  validateUser,
  validateSeller,
  validateLogin,
  validateSellerLogin,
  handleValidationErrors,
} from '../middleware/validation.js';
import { bruteForceProtect } from '../middleware/bruteForce.js';
import { blacklistToken } from '../services/tokenBlacklist.js';
import authMiddleware from '../middleware/auth.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from '../middleware/securityLogger.js';

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRY = '4h';

function signToken(payload, sessionId = crypto.randomUUID()) {
  return jwt.sign(
    { ...payload, jti: sessionId },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRY }
  );
}

const userLoginProtection = bruteForceProtect({
  maxAttempts: 15,
  windowSeconds: 15 * 60,
  lockoutSeconds: 30 * 60,
  getAccountKey: (req) => req.body?.phone,
});

const sellerLoginProtection = bruteForceProtect({
  maxAttempts: 15,
  windowSeconds: 15 * 60,
  lockoutSeconds: 30 * 60,
  getAccountKey: (req) => req.body?.email,
});

// User Registration
router.post('/register', validateUser, handleValidationErrors, async (req, res) => {
  try {
    const { name, phone, password, address } = req.body;
    const existingUser = await User.findOne({ phone });
    if (existingUser) return res.status(400).json({ error: 'Phone number already in use' });

    const user = new User({ name, phone, password, address });
    await user.save();
    const sessionId = crypto.randomUUID();
    await User.findByIdAndUpdate(user._id, { $set: { currentSessionId: sessionId } });
    const token = signToken({ id: user._id, role: 'user' }, sessionId);

    logSecurityEvent({ event: SECURITY_EVENT.REGISTER_SUCCESS, level: LOG_LEVEL.INFO, req,
      userId: user._id.toString(), role: 'user', message: 'New user registered' });

    res.status(201).json({
      message: 'User registered successfully', token,
      user: { id: user._id, name: user.name, phone: user.phone, address: user.address, role: 'user' },
    });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// User Login — brute-force protected + timing-attack safe
router.post('/login', userLoginProtection, validateLogin, handleValidationErrors, async (req, res) => {
  try {
    const { phone, password } = req.body;
    const user = await User.findOne({ phone });

    // Always run bcrypt to prevent timing-based account enumeration
    const dummyHash = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';
    const passwordMatch = user
      ? await user.matchPassword(password)
      : await bcrypt.compare(password, dummyHash);

    if (!user || !passwordMatch) {
      await req.recordFailedAttempt();
      logSecurityEvent({ event: SECURITY_EVENT.LOGIN_FAILURE, level: LOG_LEVEL.WARN, req,
        message: 'User login failure', meta: { phone } });
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (user.isActive === false) {
      return res.status(403).json({ error: 'Account suspended. Please contact support.' });
    }

    await req.clearLoginAttempts();
    const sessionId = crypto.randomUUID();
    await User.findByIdAndUpdate(user._id, { $set: { currentSessionId: sessionId } });
    const token = signToken({ id: user._id, role: 'user' }, sessionId);

    logSecurityEvent({ event: SECURITY_EVENT.LOGIN_SUCCESS, level: LOG_LEVEL.INFO, req,
      userId: user._id.toString(), role: 'user', message: 'User login successful' });

    res.json({
      message: 'Logged in successfully', token,
      user: { id: user._id, name: user.name, phone: user.phone, address: user.address, role: 'user' },
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// Seller Registration
router.post('/seller/register', validateSeller, handleValidationErrors, async (req, res) => {
  try {
    const { name, email, password } = req.body;
    const existingSeller = await Seller.findOne({ email });
    if (existingSeller) return res.status(400).json({ error: 'Email already in use' });

    const seller = new Seller({ name, email, password });
    await seller.save();
    const sessionId = crypto.randomUUID();
    await Seller.findByIdAndUpdate(seller._id, { $set: { currentSessionId: sessionId } });
    const token = signToken({ id: seller._id, role: 'seller' }, sessionId);

    logSecurityEvent({ event: SECURITY_EVENT.REGISTER_SUCCESS, level: LOG_LEVEL.INFO, req,
      userId: seller._id.toString(), role: 'seller', message: 'New seller registered' });

    res.status(201).json({
      message: 'Seller registered successfully', token,
      user: { id: seller._id, name: seller.name, email: seller.email, role: 'seller' },
    });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

// Seller Login — brute-force protected + timing-attack safe
router.post('/seller/login', sellerLoginProtection, validateSellerLogin, handleValidationErrors, async (req, res) => {
  try {
    const { email, password } = req.body;
    const seller = await Seller.findOne({ email });

    const dummyHash = '$2b$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234';
    const passwordMatch = seller
      ? await seller.matchPassword(password)
      : await bcrypt.compare(password, dummyHash);

    if (!seller || !passwordMatch) {
      await req.recordFailedAttempt();
      logSecurityEvent({ event: SECURITY_EVENT.LOGIN_FAILURE, level: LOG_LEVEL.WARN, req,
        message: 'Seller login failure', meta: { email } });
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (seller.isActive === false) {
      return res.status(403).json({ error: 'Account suspended. Please contact support.' });
    }

    await req.clearLoginAttempts();
    const sessionId = crypto.randomUUID();
    await Seller.findByIdAndUpdate(seller._id, { $set: { currentSessionId: sessionId } });
    const token = signToken({ id: seller._id, role: 'seller' }, sessionId);

    logSecurityEvent({ event: SECURITY_EVENT.LOGIN_SUCCESS, level: LOG_LEVEL.INFO, req,
      userId: seller._id.toString(), role: 'seller', message: 'Seller login successful' });

    res.json({
      message: 'Logged in successfully', token,
      user: { id: seller._id, name: seller.name, email: seller.email, role: 'seller' },
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

// Logout — blacklists the JWT so it cannot be reused even within its expiry window
router.post('/logout', authMiddleware, async (req, res) => {
  try {
    const revoked = await blacklistToken(req.token);
    if (!revoked) return res.status(503).json({ error: 'Session revocation is temporarily unavailable. Please retry logout.' });
    await req.user.constructor.updateOne({ _id: req.user._id, currentSessionId: req.tokenDecoded.jti }, { $set: { currentSessionId: null } });
    logSecurityEvent({ event: SECURITY_EVENT.LOGOUT, level: LOG_LEVEL.INFO, req,
      userId: req.user?._id?.toString(), role: req.userRole, message: 'User logged out, token revoked' });
    res.json({ message: 'Logged out successfully.' });
  } catch (err) {
    res.status(500).json({ error: 'Logout failed.' });
  }
});

// Get current authenticated user
router.get('/me', authMiddleware, async (req, res) => {
  const u = req.user;
  res.json({
    user: { id: u._id, name: u.name, phone: u.phone, email: u.email, address: u.address, role: req.userRole },
  });
});

export default router;
