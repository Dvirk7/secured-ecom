// middleware/securityLogger.js
// Structured security audit logging for all security-relevant events.
// Why: Resume states "backend security logging and monitoring" — this implements
// a real audit trail that logs WHO did WHAT from WHERE and WHEN, with severity
// levels so you can filter/alert on critical events in production.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure logs directory exists
const logsDir = path.join(__dirname, '..', 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Log levels
export const LOG_LEVEL = {
  INFO: 'INFO',
  WARN: 'WARN',
  CRITICAL: 'CRITICAL',
};

// Event types for the audit trail
export const SECURITY_EVENT = {
  // Authentication
  LOGIN_SUCCESS: 'AUTH_LOGIN_SUCCESS',
  LOGIN_FAILURE: 'AUTH_LOGIN_FAILURE',
  LOGOUT: 'AUTH_LOGOUT',
  REGISTER_SUCCESS: 'AUTH_REGISTER_SUCCESS',
  TOKEN_INVALID: 'AUTH_TOKEN_INVALID',
  TOKEN_BLACKLISTED: 'AUTH_TOKEN_BLACKLISTED',

  // Brute-force / rate limiting
  BRUTE_FORCE_BLOCKED: 'BRUTE_FORCE_BLOCKED',
  RATE_LIMIT_HIT: 'RATE_LIMIT_HIT',

  // Authorization
  ACCESS_DENIED: 'AUTHZ_ACCESS_DENIED',
  PRIVILEGE_ESCALATION_ATTEMPT: 'AUTHZ_PRIVILEGE_ESCALATION',

  // Input / data
  VALIDATION_FAILURE: 'INPUT_VALIDATION_FAILURE',
  SUSPICIOUS_INPUT: 'INPUT_SUSPICIOUS',

  // Admin actions
  ADMIN_LOGIN: 'ADMIN_LOGIN',
  ADMIN_USER_MODIFIED: 'ADMIN_USER_MODIFIED',
  ADMIN_SELLER_MODIFIED: 'ADMIN_SELLER_MODIFIED',
};

/**
 * Core logging function.
 * Writes a JSON line to logs/security.log and echoes to console.
 */
function writeLog(entry) {
  const line = JSON.stringify(entry) + '\n';

  // Console output — colour-coded for dev visibility
  const colour =
    entry.level === LOG_LEVEL.CRITICAL
      ? '\x1b[31m' // red
      : entry.level === LOG_LEVEL.WARN
      ? '\x1b[33m' // yellow
      : '\x1b[36m'; // cyan
  console.log(`${colour}[SECURITY ${entry.level}]\x1b[0m ${entry.event} | ip=${entry.ip} | ${entry.message}`);

  // Append to file (non-blocking, best-effort)
  fs.appendFile(path.join(logsDir, 'security.log'), line, (err) => {
    if (err) console.error('Failed to write security log:', err.message);
  });
}

/**
 * logSecurityEvent(options)
 * 
 * Call this from routes/middleware wherever a security-relevant action occurs.
 * 
 * @param {object} options
 * @param {string} options.event    - One of SECURITY_EVENT.*
 * @param {string} options.level    - One of LOG_LEVEL.*
 * @param {object} options.req      - Express request (for IP / requestId)
 * @param {string} [options.userId] - ID of the acting user (if known)
 * @param {string} [options.role]   - Role of the acting user
 * @param {string} [options.message]- Human-readable description
 * @param {object} [options.meta]   - Any extra key/value data to attach
 */
export function logSecurityEvent({ event, level = LOG_LEVEL.INFO, req, userId, role, message = '', meta = {} }) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    requestId: req?.requestId || 'unknown',
    ip: req?.ip || req?.connection?.remoteAddress || 'unknown',
    method: req?.method,
    path: req?.originalUrl,
    userAgent: req?.headers?.['user-agent'],
    userId: userId || null,
    role: role || null,
    message,
    ...meta,
  };

  writeLog(entry);
}

/**
 * requestIdMiddleware
 * 
 * Attaches a unique requestId to every incoming request.
 * Why: Allows correlation of security log entries across an entire
 * request lifecycle (e.g., which request triggered a rate-limit block).
 */
export function requestIdMiddleware(req, res, next) {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

/**
 * httpAuditLogger
 * 
 * Logs every HTTP request/response at INFO level after it completes.
 * Why: Provides a full audit trail of all API calls — essential for
 * detecting anomalous access patterns and post-incident forensics.
 */
export function httpAuditLogger(req, res, next) {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    const level =
      res.statusCode >= 500
        ? LOG_LEVEL.CRITICAL
        : res.statusCode === 401 || res.statusCode === 403
        ? LOG_LEVEL.WARN
        : LOG_LEVEL.INFO;

    logSecurityEvent({
      event: 'HTTP_REQUEST',
      level,
      req,
      message: `${req.method} ${req.originalUrl} → ${res.statusCode} (${duration}ms)`,
      meta: { statusCode: res.statusCode, duration },
    });
  });

  next();
}
