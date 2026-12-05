// middleware/bruteForce.js
// Redis-backed brute-force attack protection for login endpoints.
//
// Why: The general API rate limiter in server.js allows 100 requests per 15
// minutes — far too permissive for login. An attacker can still try hundreds
// of passwords. This middleware uses a SLIDING WINDOW per IP (and optionally
// per account) stored in Redis, and locks out the IP after N failures.
//
// Resume point covered: "brute-force attack protection, API rate limiting"

import redisClient from '../config/redis.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from './securityLogger.js';
import { getClientIp } from './clientIp.js';

const DEFAULTS = {
  MAX_ATTEMPTS: 5,          // failures before lockout
  WINDOW_SECONDS: 15 * 60, // 15-minute sliding window
  LOCKOUT_SECONDS: 30 * 60, // 30-minute lockout after too many failures
};

/**
 * Builds the Redis keys used to track attempts.
 * Keyed by IP so a single attacker cannot hit many accounts simultaneously.
 * An optional accountKey (e.g. phone/email) prevents credential-stuffing
 * attacks even from different IPs targeting the same account.
 */
function makeKeys(ip, accountKey) {
  return {
    attempts: `brute:attempts:${ip}`,
    lockout: `brute:lockout:${ip}`,
    accountAttempts: accountKey ? `brute:acct:${accountKey}` : null,
    accountLockout: accountKey ? `brute:acct:lock:${accountKey}` : null,
  };
}

/**
 * bruteForceProtect(options)
 * 
 * Returns an Express middleware that:
 *   1. Checks whether the IP (or account) is currently locked out → 429.
 *   2. Increments the attempt counter in Redis.
 *   3. Adds req.recordFailedAttempt() — call this in your route if the
 *      password check fails, so attempts are only counted on real failures.
 *   4. Adds req.clearLoginAttempts() — call this on successful login to
 *      reset the counter for the IP/account.
 */
export function bruteForceProtect(options = {}) {
  const {
    maxAttempts = DEFAULTS.MAX_ATTEMPTS,
    windowSeconds = DEFAULTS.WINDOW_SECONDS,
    lockoutSeconds = DEFAULTS.LOCKOUT_SECONDS,
    // A function (req) => string that extracts the account identifier from
    // the request body (e.g. phone number or email). Optional.
    getAccountKey = null,
  } = options;

  return async (req, res, next) => {
    const ip = getClientIp(req);
    const accountKey = getAccountKey ? getAccountKey(req) : null;
    const keys = makeKeys(ip, accountKey);

    try {
      // ── 1. Check IP lockout ─────────────────────────────────────────────
      // Read IP/account lockout state concurrently to avoid serial Redis round trips.
      const lockoutKeys = [keys.lockout, ...(keys.accountLockout ? [keys.accountLockout] : [])];
      const lockoutValues = await redisClient.mGet(lockoutKeys);
      const ipLocked = lockoutValues[0];
      if (ipLocked) {
        const ttl = await redisClient.ttl(keys.lockout);
        logSecurityEvent({
          event: SECURITY_EVENT.BRUTE_FORCE_BLOCKED,
          level: LOG_LEVEL.CRITICAL,
          req,
          message: `IP locked out for ${ttl}s more`,
          meta: { ip, ttl },
        });
        return res.status(429).json({
          error: 'Too many failed login attempts. Please try again later.',
          retryAfter: ttl,
        });
      }

      // ── 2. Check account lockout (if account key available) ─────────────
      if (keys.accountLockout) {
        const acctLocked = lockoutValues[1];
        if (acctLocked) {
          const ttl = await redisClient.ttl(keys.accountLockout);
          logSecurityEvent({
            event: SECURITY_EVENT.BRUTE_FORCE_BLOCKED,
            level: LOG_LEVEL.CRITICAL,
            req,
            message: `Account locked out for ${ttl}s more`,
            meta: { account: accountKey, ttl },
          });
          return res.status(429).json({
            error: 'Account temporarily locked. Please try again later.',
            retryAfter: ttl,
          });
        }
      }

      // ── 3. Attach helpers to req for the route handler to call ──────────

      req.recordFailedAttempt = async () => {
        try {
          // Increment IP counter
          const ipCount = await redisClient.incr(keys.attempts);
          await redisClient.expire(keys.attempts, windowSeconds);

          if (ipCount >= maxAttempts) {
            await redisClient.setEx(keys.lockout, lockoutSeconds, '1');
            logSecurityEvent({
              event: SECURITY_EVENT.BRUTE_FORCE_BLOCKED,
              level: LOG_LEVEL.CRITICAL,
              req,
              message: `IP locked out after ${ipCount} failures`,
              meta: { ip, failureCount: ipCount },
            });
          }

          // Increment account counter (if applicable)
          if (keys.accountAttempts) {
            const acctCount = await redisClient.incr(keys.accountAttempts);
            await redisClient.expire(keys.accountAttempts, windowSeconds);
            if (acctCount >= maxAttempts) {
              await redisClient.setEx(keys.accountLockout, lockoutSeconds, '1');
            }
          }
        } catch (err) {
          // Redis unavailable — degrade gracefully, don't block login
          console.error('Brute-force counter error:', err.message);
        }
      };

      req.clearLoginAttempts = async () => {
        try {
          // One Redis DEL command replaces four sequential network round trips.
          const keysToClear = [keys.attempts, keys.lockout];
          if (keys.accountAttempts) keysToClear.push(keys.accountAttempts, keys.accountLockout);
          await redisClient.del(keysToClear);
        } catch (err) {
          console.error('Brute-force clear error:', err.message);
        }
      };

      next();
    } catch (err) {
      // Redis down — fail open (log it, don't block users)
      console.error('Brute-force middleware error:', err.message);
      req.recordFailedAttempt = async () => {};
      req.clearLoginAttempts = async () => {};
      next();
    }
  };
}
