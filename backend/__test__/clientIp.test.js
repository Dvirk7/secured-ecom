import { describe, expect, test } from '@jest/globals';
import { getClientIp, normalizeClientIp } from '../middleware/clientIp.js';

describe('client IP normalization', () => {
  test('converts IPv4-mapped IPv6 to IPv4', () => {
    expect(normalizeClientIp('::ffff:192.168.0.187')).toBe('192.168.0.187');
  });

  test('preserves valid IPv4 and IPv6', () => {
    expect(normalizeClientIp('203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeClientIp('2001:db8::1')).toBe('2001:db8::1');
  });

  test('rejects malformed and ambiguous forwarded values', () => {
    expect(normalizeClientIp('not-an-ip')).toBeNull();
    expect(normalizeClientIp('203.0.113.7, 100.64.0.1')).toBeNull();
  });

  test('prefers Railway X-Real-IP over the internal socket peer', () => {
    const req = {
      headers: { 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.9' },
      socket: { remoteAddress: '::ffff:100.64.0.12' },
    };
    expect(getClientIp(req)).toBe('203.0.113.7');
  });

  test('does not mislabel a Railway shared-space peer as a visitor', () => {
    const req = {
      headers: {},
      socket: { remoteAddress: '::ffff:100.64.0.12' },
    };
    expect(getClientIp(req)).toBe('unknown');
  });

  test('uses the socket address when no Railway edge header is present', () => {
    const req = {
      headers: {},
      socket: { remoteAddress: '::ffff:192.168.0.187' },
    };
    expect(getClientIp(req)).toBe('192.168.0.187');
  });
});
