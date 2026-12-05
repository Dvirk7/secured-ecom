import { isIP } from 'node:net';

export function normalizeClientIp(value) {
  if (typeof value !== 'string') return null;
  const ip = value.trim();
  if (!ip || ip.includes(',')) return null;
  if (ip.toLowerCase().startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    return isIP(mapped) === 4 ? mapped : null;
  }
  return isIP(ip) ? ip : null;
}

function isRailwaySharedPeer(ip) {
  if (isIP(ip) !== 4) return false;
  const octets = ip.split('.').map(Number);
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

/**
 * Railway public HTTP ingress overwrites X-Real-IP with the connecting
 * visitor address. The Vercel frontend calls the Railway API directly.
 * Do not trust arbitrary X-Forwarded-For chains or browser-supplied headers.
 */
export function getClientIp(req) {
  if (req?.clientIp) return req.clientIp;
  const edgeIp = normalizeClientIp(req?.headers?.['x-real-ip']);
  if (edgeIp) return edgeIp;

  const peer = normalizeClientIp(req?.socket?.remoteAddress || req?.connection?.remoteAddress);
  // 100.64.0.0/10 is shared address space commonly used for Railway peers;
  // without the edge header it is not a verified visitor address.
  if (peer && isRailwaySharedPeer(peer)) return 'unknown';
  return peer || 'unknown';
}

export function clientIpMiddleware(req, res, next) {
  req.clientIp = getClientIp(req);
  next();
}
