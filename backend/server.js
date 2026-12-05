// Backend API Server — Security-hardened version
// 
// Security additions vs original:
//   1. requestIdMiddleware — unique ID on every request for audit correlation
//   2. httpAuditLogger — structured HTTP audit log to logs/security.log
//   3. mongoSanitize — strips MongoDB operator keys from req.body/query/params
//   4. Dedicated stricter rate-limiters for auth endpoints (20 req/15min)
//   5. Helmet configured with strict Content-Security-Policy
//   6. JSON body limit kept at 10kb to reduce DoS surface
//   7. JWT_SECRET enforced from env (crash in production if missing)

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { createServer } from 'http';

// Route Imports
import authRoutes from './routes/auth.js';
import productRoutes from './routes/product.js';
import cartRoutes from './routes/cart.js';
import orderRoutes from './routes/order.js';
import userRoutes from './routes/user.js';
import searchRoutes from './routes/search.js';
import sellerRoutes from './routes/seller.js';
import uploadRoutes from './routes/upload.js';
import adminRoutes from './routes/admin.js';
import communityRoutes from './routes/community.js';

// Database & Redis Configuration
import { connectDB, isConnected } from './config/database.js';
import redisClient from './config/redis.js';

// WebSocket Configuration
import { initializeWebSocket } from './websocket/handler.js';

// Security Middleware
import { requestIdMiddleware, httpAuditLogger, logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from './middleware/securityLogger.js';
import { ipBlocklistMiddleware } from './middleware/ipBlocklist.js';
import { clientIpMiddleware, getClientIp } from './middleware/clientIp.js';
import { mongoSanitize } from './middleware/validation.js';

dotenv.config();

// Fail fast in production if secrets are not configured
if (process.env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET) {
    console.error('FATAL: JWT_SECRET is not set. Refusing to start in production.');
    process.exit(1);
  }
  if (!process.env.REDIS_PASSWORD) {
    console.warn('WARNING: REDIS_PASSWORD is not configured; use authenticated managed Redis in production.');
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// Set TRUST_PROXY_HOPS to the exact number of trusted reverse proxies used by the host.
if (process.env.TRUST_PROXY_HOPS) {
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS);
  if (!Number.isInteger(proxyHops) || proxyHops < 1 || proxyHops > 5) throw new Error('TRUST_PROXY_HOPS must be an integer from 1 to 5.');
  app.set('trust proxy', proxyHops);
}
const PORT = process.env.PORT || 5000;

// ── 1. Request ID — attach before anything else for audit correlation ─────────
app.use(requestIdMiddleware);
app.use(clientIpMiddleware);

// ── 2. Security Headers via Helmet ────────────────────────────────────────────
// Why: Helmet sets ~14 HTTP headers that defend against clickjacking, MIME
// sniffing, cross-site scripting, and protocol downgrade attacks.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com'],
      connectSrc: ["'self'"],
      frameSrc: ["'none'"],
      objectSrc: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false, // Needed for some image use-cases
}));

// ── 3. CORS ───────────────────────────────────────────────────────────────────
const configuredOrigins = (process.env.FRONTEND_URL || '')
  .split(',').map((origin) => origin.trim()).filter(Boolean);
const developmentOrigins = ['http://localhost:3000', 'http://localhost:5173'];
const allowedOrigins = process.env.NODE_ENV === 'production'
  ? configuredOrigins
  : [...developmentOrigins, ...configuredOrigins];

app.use(cors({
  origin: (origin, callback) => {
    // Non-browser tools and same-origin requests may omit Origin.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['X-Total-Count', 'X-Page', 'X-Page-Size', 'X-Total-Pages'],
}));

// Apply IP blocks after CORS and Helmet so the frontend can render the
// dedicated restricted-access experience without weakening browser controls.
app.use(ipBlocklistMiddleware);

// ── 4. Body Parsing — 10kb limit to reduce DoS surface ───────────────────────
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ── 5. NoSQL Injection Sanitization ──────────────────────────────────────────
// Why: Strips MongoDB operator keys (e.g. $gt, $where) from all user input.
// Must run AFTER body parsing but BEFORE route handlers.
app.use(mongoSanitize);

// ── 6. HTTP Audit Logging ─────────────────────────────────────────────────────
// Why: Every request/response is logged with status code, duration, IP, and
// requestId — essential for security monitoring and incident response.
app.use(httpAuditLogger);

// ── 7. Rate Limiting ──────────────────────────────────────────────────────────
// Record each rate-limit condition once per IP + endpoint per 15-minute window.
// The limiter still rejects every excess request; this only prevents the audit
// collection from being flooded by repeated 429s from the same client/route.
const rateLimitLogCooldown = new Map();
function logRateLimitOnce(req, limiterName, message, limit) {
  const ip = getClientIp(req);
  const route = String(req.originalUrl || req.path || '').split('?')[0];
  const key = `${limiterName}:${ip}:${route}`;
  const now = Date.now();
  const lastLoggedAt = rateLimitLogCooldown.get(key) || 0;
  if (now - lastLoggedAt < 15 * 60 * 1000) return;
  if (rateLimitLogCooldown.size >= 10000) {
    for (const [storedKey, timestamp] of rateLimitLogCooldown) {
      if (now - timestamp >= 15 * 60 * 1000) rateLimitLogCooldown.delete(storedKey);
    }
    if (rateLimitLogCooldown.size >= 10000) rateLimitLogCooldown.delete(rateLimitLogCooldown.keys().next().value);
  }
  rateLimitLogCooldown.set(key, now);
  logSecurityEvent({ event: SECURITY_EVENT.RATE_LIMIT_HIT, level: LOG_LEVEL.WARN, req,
    message, meta: { limit, windowMinutes: 15, limiter: limiterName, deduplicated: true } });
}

// General API limiter — 100 requests per 15 minutes
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
  keyGenerator: (req) => getClientIp(req),
  handler: (req, res) => {
    logRateLimitOnce(req, 'general-api', 'General API rate limit exceeded', 100);
    res.status(429).json({ error: 'Too many requests, please try again later' });
  },
});

// Stricter limiter for auth endpoints — 20 requests per 15 minutes
// Why: Even with brute-force protection at the app layer, a network-layer
// rate limit prevents excessive unauthenticated traffic reaching the DB.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication requests, please try again later' },
  keyGenerator: (req) => getClientIp(req),
  handler: (req, res) => {
    logRateLimitOnce(req, 'authentication-api', 'Authentication API rate limit exceeded', 20);
    res.status(429).json({ error: 'Too many authentication requests, please try again later' });
  },
});

app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter);
app.use('/api/admin/login', authLimiter);

// ── 8. Static File Serving ────────────────────────────────────────────────────
app.use('/uploads', (req, res, next) => {
  res.header('Cross-Origin-Resource-Policy', 'cross-origin');
  res.header('Access-Control-Allow-Origin', '*');
  next();
}, express.static(path.join(__dirname, 'uploads')));

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}

// ── 9. Database Connection ────────────────────────────────────────────────────
// Keep the HTTP process alive during a temporary MongoDB outage so the health
// endpoint and static frontend can report degraded status. Retry with backoff.
let dbRetryDelayMs = 5000;
async function connectWithRetry() {
  try {
    await connectDB();
    dbRetryDelayMs = 5000;
    console.log('MongoDB connection initialized');
  } catch (error) {
    console.error('MongoDB is unavailable; retrying connection:', error.message);
    const delay = dbRetryDelayMs;
    dbRetryDelayMs = Math.min(dbRetryDelayMs * 2, 30000);
    const retryTimer = setTimeout(connectWithRetry, delay);
    retryTimer.unref?.();
  }
}
if (process.env.NODE_ENV !== 'test') connectWithRetry();

// ── 10. Health Check ──────────────────────────────────────────────────────────
// Note: health endpoint does NOT leak stack traces or internal details
const healthCheck = (req, res) => {
  const healthy = isConnected() && redisClient.isReady;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
  });
};

app.get('/health', healthCheck);
app.get('/api/health', healthCheck);

// ── 11. API Routes ────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/users', userRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/seller', sellerRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/community', communityRoutes);

// ── 12. 404 Handler ───────────────────────────────────────────────────────────
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// ── 13. Global Error Handler ──────────────────────────────────────────────────
// Why: Never leak stack traces to the client in production — they reveal
// internal paths, dependency versions, and logic that aids attackers.
app.use((err, req, res, next) => {
  const isDev = process.env.NODE_ENV === 'development';
  console.error('Unhandled error:', err);
  res.status(err.status || 500).json({
    error: isDev ? err.message : 'Internal server error',
    ...(isDev && { stack: err.stack }),
  });
});

// ── Start Server ──────────────────────────────────────────────────────────────
const httpServer = createServer(app);
initializeWebSocket(httpServer);

if (process.env.NODE_ENV !== 'test') {
  httpServer.listen(PORT, () => {
    console.log(`🚀 Backend API server running on http://localhost:${PORT}`);
    console.log(`🔌 WebSocket server running on ws://localhost:${PORT}`);
    console.log(`📊 Health check: http://localhost:${PORT}/health`);
    console.log(`🔗 Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:3000'}`);
    console.log(`🔐 Security logging: ${path.join(__dirname, 'logs', 'security.log')}`);
  });
}

export default app;
