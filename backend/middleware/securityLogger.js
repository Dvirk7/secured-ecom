// middleware/securityLogger.js
// Structured security audit logging for all security-relevant events.
// Why: Resume states "backend security logging and monitoring" — this implements
// a real audit trail that logs WHO did WHAT from WHERE and WHEN, with severity
// levels so you can filter/alert on critical events in production.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import SecurityEvent from '../models/SecurityEvent.js';
import { getClientIp } from './clientIp.js';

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
  ORDER_STATUS_UPDATED: 'ORDER_STATUS_UPDATED',
  SUSPICIOUS_ACTIVITY: 'SUSPICIOUS_ACTIVITY',
  SESSION_IP_CHANGE: 'SESSION_IP_CHANGE',
  IP_BLOCKLIST_DENIED: 'IP_BLOCKLIST_DENIED',
  IP_BLOCKLIST_ADDED: 'IP_BLOCKLIST_ADDED',
  IP_BLOCKLIST_REMOVED: 'IP_BLOCKLIST_REMOVED',
  SECURITY_REPORT_EXPORTED: 'SECURITY_REPORT_EXPORTED',
};


const SENSITIVE_META_KEYS = /password|token|secret|email|phone|account|credential/i;
function redactMeta(value) {
  if (Array.isArray(value)) return value.map(redactMeta);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    SENSITIVE_META_KEYS.test(key) ? '[REDACTED]' : redactMeta(item),
  ]));
}

// Sliding-window detector for repeated authentication failures. The existing
// Redis lockout remains authoritative; this creates a separate analyst alert.
const failedLoginsByIp = new Map();
const ALERT_WINDOW_MS = 10 * 60 * 1000;
const ALERT_THRESHOLD = 5;
const ALERT_COOLDOWN_MS = 10 * 60 * 1000;

function detectRepeatedFailures(entry) {
  if (entry.event !== SECURITY_EVENT.LOGIN_FAILURE || !entry.ip || entry.ip === 'unknown') return null;
  const now = Date.now();
  if (!failedLoginsByIp.has(entry.ip) && failedLoginsByIp.size >= 10000) {
    const oldestIp = failedLoginsByIp.keys().next().value;
    if (oldestIp) failedLoginsByIp.delete(oldestIp);
  }
  const current = failedLoginsByIp.get(entry.ip) || { times: [], lastAlert: 0 };
  current.times = current.times.filter((time) => now - time <= ALERT_WINDOW_MS);
  current.times.push(now);
  if (current.times.length >= ALERT_THRESHOLD && now - current.lastAlert >= ALERT_COOLDOWN_MS) {
    current.lastAlert = now;
    failedLoginsByIp.set(entry.ip, current);
    return current.times.length;
  }
  failedLoginsByIp.set(entry.ip, current);
  return null;
}

// Correlate a successful login with recent failures and detect rapid source-IP
// changes for the same account. These are analyst signals, not auto-lock rules.
const recentSuccessfulSessions = new Map();
function detectLoginAnomalies(entry) {
  if (!entry.userId || !entry.ip || entry.ip === 'unknown' || entry.event !== SECURITY_EVENT.LOGIN_SUCCESS) return [];
  const alerts = [];
  const now = Date.now();
  const failures = failedLoginsByIp.get(entry.ip);
  const recentFailures = failures?.times?.filter((time) => now - time <= ALERT_WINDOW_MS).length || 0;
  if (recentFailures >= 3) {
    alerts.push({ event: SECURITY_EVENT.SUSPICIOUS_ACTIVITY, level: LOG_LEVEL.CRITICAL,
      message: 'Successful sign-in followed multiple failed authentication attempts from the same IP',
      meta: { detectionRule: 'FAILURES_THEN_SUCCESS', failureCount: recentFailures, windowMinutes: 10, confidence: 'medium' } });
  }
  const previous = recentSuccessfulSessions.get(entry.userId);
  if (previous && previous.ip !== entry.ip && now - previous.at <= 30 * 60 * 1000) {
    alerts.push({ event: SECURITY_EVENT.SESSION_IP_CHANGE, level: LOG_LEVEL.WARN,
      message: 'Account signed in from a different IP within 30 minutes',
      meta: { detectionRule: 'SESSION_SOURCE_CHANGE', previousIp: previous.ip, currentIp: entry.ip, confidence: 'low' } });
  }
  if (recentSuccessfulSessions.size >= 10000 && !previous) recentSuccessfulSessions.delete(recentSuccessfulSessions.keys().next().value);
  recentSuccessfulSessions.set(entry.userId, { ip: entry.ip, at: now });
  return alerts;
}

/**
 * Core logging function.
 * Writes a JSON line to logs/security.log and echoes to console.
 */
function safeRequestPath(req) {
  const pathValue = String(req?.path || req?.originalUrl || '').split('?')[0];
  return pathValue.replace(/(\/invoice\/[^/]+\/)[^/]+/i, '$1[REDACTED]');
}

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

  // Append to file (non-blocking, best-effort). This preserves the original
  // local audit trail while MongoDB provides searchable dashboard history.
  fs.appendFile(path.join(logsDir, 'security.log'), line, (err) => {
    if (err) console.error('Failed to write security log:', err.message);
  });

  // Avoid persisting routine HTTP access records to keep the security collection
  // focused on security events. Logging must never break the protected request.
  if (entry.event !== 'HTTP_REQUEST' && mongoose.connection.readyState === 1) {
    SecurityEvent.create(entry).catch((err) => {
      console.error('Failed to persist security event:', err.message);
    });
  }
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
    ip: getClientIp(req),
    method: req?.method,
    path: safeRequestPath(req),
    userAgent: req?.headers?.['user-agent'],
    userId: userId || null,
    role: role || null,
    message,
    meta: redactMeta(meta),
  };

  writeLog(entry);

  const correlatedAlerts = detectLoginAnomalies(entry);
  for (const alert of correlatedAlerts) {
    writeLog({ ...entry, ...alert, timestamp: new Date().toISOString() });
  }

  const failureCount = detectRepeatedFailures(entry);
  if (failureCount) {
    writeLog({
      ...entry,
      timestamp: new Date().toISOString(),
      event: SECURITY_EVENT.SUSPICIOUS_ACTIVITY,
      level: LOG_LEVEL.CRITICAL,
      message: `Repeated authentication failures detected from this IP (${failureCount} in 10 minutes)`,
      meta: { detectionRule: 'AUTH_FAILURE_BURST', failureCount, windowMinutes: 10 },
    });
  }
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
      message: `${req.method} ${safeRequestPath(req)} → ${res.statusCode} (${duration}ms)`,
      meta: { statusCode: res.statusCode, duration },
    });
  });

  next();
}
