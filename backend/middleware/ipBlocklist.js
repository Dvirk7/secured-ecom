import { isIP } from 'node:net';
import mongoose from 'mongoose';
import IpBlock from '../models/IpBlock.js';
import { getClientIp, normalizeClientIp } from './clientIp.js';
import { logSecurityEvent, LOG_LEVEL, SECURITY_EVENT } from './securityLogger.js';

const CACHE_TTL_MS = 15000;
const blockCache = new Map();
const lastBlockedLog = new Map();

export function normalizeIp(value) {
  return normalizeClientIp(String(value || ''));
}

export function invalidateIpBlockCache(ip) {
  if (ip) blockCache.delete(ip);
  else blockCache.clear();
}

export async function ipBlocklistMiddleware(req, res, next) {
  const ip = normalizeIp(getClientIp(req));
  if (!ip || mongoose.connection.readyState !== 1) return next();

  try {
    const now = Date.now();
    let blocked = blockCache.get(ip);
    if (!blocked || blocked.checkedAt + CACHE_TTL_MS < now) {
      const entry = await IpBlock.findOne({
        ip: { $in: isIP(ip) === 4 ? [ip, `::ffff:${ip}`] : [ip] },
        active: true,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date(now) } }],
      }).select('_id ip reason source expiresAt createdAt lastBlockedAt').lean();
      blocked = { checkedAt: now, entry };
      if (blockCache.size > 5000) blockCache.clear();
      blockCache.set(ip, blocked);
    }

    if (blocked.entry) {
      const lastLogged = lastBlockedLog.get(ip) || 0;
      if (now - lastLogged > 60000) {
        lastBlockedLog.set(ip, now);
        if (lastBlockedLog.size > 5000) lastBlockedLog.clear();
        logSecurityEvent({
          event: SECURITY_EVENT.IP_BLOCKLIST_DENIED, level: LOG_LEVEL.WARN, req,
          message: 'Request denied by the internal IP blocklist',
          meta: { blockId: blocked.entry._id.toString(), source: blocked.entry.source },
        });
      }
      return res.status(403).json({
        code: 'IP_BLOCKED',
        error: 'Access denied by the application security policy.',
        block: {
          ip: blocked.entry.ip,
          reason: blocked.entry.reason,
          blockedAt: blocked.entry.lastBlockedAt || blocked.entry.createdAt,
          expiresAt: blocked.entry.expiresAt,
          source: blocked.entry.source,
          reference: blocked.entry._id.toString(),
        },
      });
    }
    return next();
  } catch (error) {
    // A monitoring-store outage must not take the commerce API offline.
    // Health endpoint reports the degraded persistence state to administrators.
    return next();
  }
}
