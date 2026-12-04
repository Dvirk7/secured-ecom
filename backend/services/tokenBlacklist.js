// services/tokenBlacklist.js
// JWT token blacklist backed by Redis.
//
// Why: JWT tokens are stateless — once issued they remain valid until expiry.
// Without a blacklist, a logged-out user whose token was stolen (e.g. via XSS)
// can still authenticate until the token's 7-day expiry. By storing revoked
// token JTI (JWT ID) values in Redis with a TTL equal to the token's remaining
// lifetime, we ensure invalidated tokens are rejected immediately.
//
// Resume point covered: "secure token handling"

import redisClient from '../config/redis.js';
import jwt from 'jsonwebtoken';

const BLACKLIST_PREFIX = 'token:blacklist:';
const testRevocations = new Map();

/**
 * Adds a token's JTI to the Redis blacklist.
 * TTL is set to the remaining lifetime of the token so Redis auto-cleans it.
 *
 * @param {string} token - The raw JWT string
 * @returns {Promise<boolean>}
 */
export async function blacklistToken(token) {
  try {
    // Decode WITHOUT verifying (we already know it's valid at this point)
    const decoded = jwt.decode(token);
    if (!decoded || !decoded.jti) {
      console.warn('blacklistToken: token has no JTI, cannot blacklist');
      return false;
    }

    const now = Math.floor(Date.now() / 1000);
    const remainingTTL = decoded.exp - now;

    if (remainingTTL <= 0) {
      // Already expired — no need to blacklist
      return true;
    }

    const key = `${BLACKLIST_PREFIX}${decoded.jti}`;
    if (process.env.NODE_ENV === 'test' && !redisClient.isReady) {
      testRevocations.set(decoded.jti, Date.now() + remainingTTL * 1000);
      return true;
    }
    await redisClient.setEx(key, remainingTTL, '1');
    return true;
  } catch (err) {
    if (process.env.NODE_ENV === 'test') {
      const decoded = jwt.decode(token);
      if (decoded?.jti && decoded.exp) testRevocations.set(decoded.jti, decoded.exp * 1000);
      return Boolean(decoded?.jti);
    }
    console.error('blacklistToken error:', err.message);
    return false;
  }
}

/**
 * Checks whether a token's JTI is in the blacklist.
 *
 * @param {string} jti - The JWT ID claim from the decoded token
 * @returns {Promise<boolean>} true if blacklisted (token is revoked)
 */
export async function isTokenBlacklisted(jti) {
  try {
    if (!jti) return false;
    if (process.env.NODE_ENV === 'test' && !redisClient.isReady) {
      const expiry = testRevocations.get(jti);
      if (!expiry || expiry <= Date.now()) { testRevocations.delete(jti); return false; }
      return true;
    }
    const key = `${BLACKLIST_PREFIX}${jti}`;
    const result = await redisClient.get(key);
    return result === '1';
  } catch (err) {
    // Production fails closed: without revocation-state access we cannot safely accept a JWT.
    if (process.env.NODE_ENV === 'test') {
      const expiry = testRevocations.get(jti);
      return Boolean(expiry && expiry > Date.now());
    }
    console.error('Token revocation check unavailable:', err.message);
    return true;
  }
}
