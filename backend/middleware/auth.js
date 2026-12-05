import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Seller from '../models/Seller.js';
import { isTokenBlacklisted } from '../services/tokenBlacklist.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from './securityLogger.js';

// Security fix: crash loudly in production if JWT_SECRET is not set.
// The fallback 'secretKey' is a well-known insecure default — anyone who
// has read this code can forge tokens against an unpatched deployment.
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}

const JWT_SECRET = process.env.JWT_SECRET;

const authMiddleware = async (req, res, next) => {
  try {
    // ── 1. Extract Bearer token ────────────────────────────────────────────
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      logSecurityEvent({
        event: SECURITY_EVENT.TOKEN_INVALID,
        level: LOG_LEVEL.WARN,
        req,
        message: 'No bearer token provided',
      });
      return res.status(401).json({ error: 'Authentication failed. No token provided.' });
    }

    const token = authHeader.split(' ')[1];

    // ── 2. Verify signature and expiry ─────────────────────────────────────
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      logSecurityEvent({
        event: SECURITY_EVENT.TOKEN_INVALID,
        level: LOG_LEVEL.WARN,
        req,
        message: `Token verification failed: ${err.message}`,
      });
      return res.status(401).json({ error: 'Authentication failed. Invalid token.' });
    }

    // ── 3. Check token blacklist (covers logged-out tokens) ────────────────
    // Why: Without this check a stolen token remains usable until expiry
    // even after the legitimate user logs out.
    if (decoded.jti && await isTokenBlacklisted(decoded.jti)) {
      logSecurityEvent({
        event: SECURITY_EVENT.TOKEN_BLACKLISTED,
        level: LOG_LEVEL.WARN,
        req,
        userId: decoded.id,
        role: decoded.role,
        message: 'Attempt to use a revoked token',
        meta: { jti: decoded.jti },
      });
      return res.status(401).json({ error: 'Authentication failed. Token has been revoked.' });
    }

    // ── 4. Load user / seller from DB and check account is still active ────
    if (decoded.role === 'user') {
      const user = await User.findById(decoded.id).select('+currentSessionId');
      if (!user) {
        logSecurityEvent({ event: SECURITY_EVENT.TOKEN_INVALID, level: LOG_LEVEL.WARN, req,
          message: 'Token references non-existent user', meta: { userId: decoded.id } });
        return res.status(401).json({ error: 'Authentication failed.' });
      }
      if (!decoded.jti || user.currentSessionId !== decoded.jti) {
        return res.status(401).json({ error: 'This session is no longer active. Please sign in again.' });
      }
      // Respect account suspension (isActive flag set by admin)
      if (user.isActive === false) {
        return res.status(403).json({ error: 'Account suspended.' });
      }
      req.user = user;
      req.userRole = 'user';
    } else if (decoded.role === 'seller') {
      const seller = await Seller.findById(decoded.id).select('+currentSessionId');
      if (!seller) {
        logSecurityEvent({ event: SECURITY_EVENT.TOKEN_INVALID, level: LOG_LEVEL.WARN, req,
          message: 'Token references non-existent seller', meta: { sellerId: decoded.id } });
        return res.status(401).json({ error: 'Authentication failed.' });
      }
      if (!decoded.jti || seller.currentSessionId !== decoded.jti) {
        return res.status(401).json({ error: 'This session is no longer active. Please sign in again.' });
      }
      if (seller.isActive === false) {
        return res.status(403).json({ error: 'Account suspended.' });
      }
      req.user = seller;
      req.userRole = 'seller';
    } else {
      logSecurityEvent({
        event: SECURITY_EVENT.ACCESS_DENIED,
        level: LOG_LEVEL.WARN,
        req,
        message: `Invalid role in token: ${decoded.role}`,
      });
      return res.status(403).json({ error: 'Invalid user role.' });
    }

    // Store decoded token on request for downstream use (e.g. logout needs jti)
    req.token = token;
    req.tokenDecoded = decoded;

    next();
  } catch (error) {
    logSecurityEvent({
      event: SECURITY_EVENT.TOKEN_INVALID,
      level: LOG_LEVEL.CRITICAL,
      req,
      message: `Unexpected auth error: ${error.message}`,
    });
    res.status(401).json({ error: 'Authentication failed.' });
  }
};

export { authMiddleware };
export default authMiddleware;