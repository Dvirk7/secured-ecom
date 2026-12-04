// config/redis.js
// Redis client configuration.
//
// Security fix: Credentials were previously hardcoded as fallback values.
// Why this is dangerous: Anyone who reads this source code (e.g. a public
// GitHub repo) immediately has working Redis credentials. All credentials
// MUST come from environment variables only.

import { createClient } from 'redis';
import dotenv from 'dotenv';

dotenv.config();

// Security: Warn loudly if Redis password is not set from environment
if (!process.env.REDIS_PASSWORD && process.env.NODE_ENV === 'production') {
  console.warn('⚠️  WARNING: REDIS_PASSWORD not set in environment. Redis may not connect.');
}

const redisClient = createClient({
  username: process.env.REDIS_USERNAME || 'default',
  password: process.env.REDIS_PASSWORD,   // No hardcoded fallback — must be set in .env
  socket: {
    host: process.env.REDIS_HOST,
    port: Number(process.env.REDIS_PORT || 6379),
    // Set REDIS_TLS=true when the managed Redis provider requires TLS.
    ...(process.env.REDIS_TLS === 'true' ? { tls: true } : {}),
    // Reconnect strategy: exponential backoff, max 30s
    reconnectStrategy: (retries) => Math.min(retries * 100, 30000),
  },
});

// Track whether we've already warned about Redis to avoid duplicate warnings
let _redisWarned = false;

redisClient.on('connect', () => {
  console.log('✅ Successfully connected to Redis');
});

redisClient.on('error', (err) => {
  // Log full error object to aid diagnostics (stack, code, etc.)
  console.error('❌ Redis Client Error:', err);
  if (!_redisWarned) {
    console.warn('⚠️  Server will continue without Redis caching');
    _redisWarned = true;
  }
});

redisClient.on('ready', () => {
  console.log('✅ Redis client is ready');
  _redisWarned = false; // clear warning state when connection recovers
});

// Connect to Redis (don't block server startup if Redis fails)
redisClient.connect().catch((err) => {
  // connect() may reject and also emit an 'error' event; avoid duplicate warnings
  console.error('❌ Failed to connect to Redis:', err);
  if (!_redisWarned) {
    console.warn('⚠️  Server will continue without Redis caching');
    _redisWarned = true;
  }
});

// ── Cache Utility Functions ───────────────────────────────────────────────────

export const cacheUtil = {
  async get(key) {
    try {
      const data = await redisClient.get(key);
      return data ? JSON.parse(data) : null;
    } catch (err) {
      console.error('Redis GET error:', err);
      return null;
    }
  },

  async set(key, value, ttl = 3600) {
    try {
      await redisClient.setEx(key, ttl, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error('Redis SET error:', err);
      return false;
    }
  },

  async del(key) {
    try {
      await redisClient.del(key);
      return true;
    } catch (err) {
      console.error('Redis DEL error:', err);
      return false;
    }
  },

  async delPattern(pattern) {
    try {
      // SCAN avoids blocking Redis with KEYS on a large production keyspace.
      let batch = [];
      for await (const key of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) {
        batch.push(key);
        if (batch.length >= 100) {
          await redisClient.del(batch);
          batch = [];
        }
      }
      if (batch.length) await redisClient.del(batch);
      return true;
    } catch (err) {
      console.error('Redis DEL pattern error:', err.message);
      return false;
    }
  },

  async exists(key) {
    try {
      return (await redisClient.exists(key)) === 1;
    } catch (err) {
      return false;
    }
  },

  async flushAll() {
    try {
      await redisClient.flushAll();
      return true;
    } catch (err) {
      return false;
    }
  },

  async addRecentSearch(userId, searchQuery, maxResults = 10) {
    try {
      const key = `recent_searches:${userId}`;
      const searchData = JSON.stringify({ query: searchQuery, timestamp: Date.now() });
      await redisClient.lPush(key, searchData);
      await redisClient.lTrim(key, 0, maxResults - 1);
      await redisClient.expire(key, 30 * 24 * 60 * 60);
      return true;
    } catch (err) {
      console.error('Redis addRecentSearch error:', err);
      return false;
    }
  },

  async getRecentSearches(userId, limit = 10) {
    try {
      const searches = await redisClient.lRange(`recent_searches:${userId}`, 0, limit - 1);
      return searches.map(s => JSON.parse(s));
    } catch (err) {
      return [];
    }
  },

  async clearRecentSearches(userId) {
    try {
      await redisClient.del(`recent_searches:${userId}`);
      return true;
    } catch (err) {
      return false;
    }
  },

  async addRecentlyViewed(userId, product, maxProducts = 20) {
    try {
      const key = `recently_viewed:${userId}`;
      const productData = JSON.stringify({ ...product, viewedAt: Date.now() });
      await redisClient.lRem(key, 0, productData);
      await redisClient.lPush(key, productData);
      await redisClient.lTrim(key, 0, maxProducts - 1);
      await redisClient.expire(key, 30 * 24 * 60 * 60);
      return true;
    } catch (err) {
      return false;
    }
  },

  async getRecentlyViewed(userId, limit = 10) {
    try {
      const products = await redisClient.lRange(`recently_viewed:${userId}`, 0, limit - 1);
      return products.map(p => JSON.parse(p));
    } catch (err) {
      return [];
    }
  },
};

process.on('SIGTERM', async () => {
  try {
    if (redisClient && typeof redisClient.quit === 'function' && redisClient.isOpen) {
      await redisClient.quit();
    }
  } catch (e) {
    // best-effort shutdown — log but don't block termination
    console.warn('Redis shutdown error:', e);
  }
});

export default redisClient;
