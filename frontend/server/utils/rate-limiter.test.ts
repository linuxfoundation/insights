// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createHash } from 'crypto';

import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import type { RateLimiterConfig } from '../types/rate-limiter';

const getHeadersMock = vi.fn();

vi.mock('h3', () => ({
  getHeaders: (event: H3Event) => getHeadersMock(event),
}));

// Import after mocks so the module picks up the mocked dependencies.
import { checkRateLimit, getSubnet } from './rate-limiter';

interface RedisMockOptions {
  count: number;
  oldestScore: number | null;
  simulateError?: {
    operation: 'zRemRangeByScore' | 'zAdd' | 'zCount' | 'zRange' | 'zScore' | 'expire';
    error: Error;
  };
}

function createRedisMock({ count, oldestScore, simulateError }: RedisMockOptions) {
  const zRemRangeByScore = vi.fn().mockResolvedValue(undefined);
  const zAdd = vi.fn().mockResolvedValue(undefined);
  const expire = vi.fn().mockResolvedValue(undefined);
  const zCount = vi.fn().mockResolvedValue(count);
  const zRange = vi.fn().mockResolvedValue(count > 0 ? ['oldest-request'] : []);
  const zScore = vi.fn().mockResolvedValue(oldestScore);

  // Apply error simulation if specified
  if (simulateError) {
    const mockFn = {
      zRemRangeByScore,
      zAdd,
      expire,
      zCount,
      zRange,
      zScore,
    }[simulateError.operation];

    if (mockFn) {
      mockFn.mockRejectedValue(simulateError.error);
    }
  }

  return {
    zRemRangeByScore,
    zAdd,
    expire,
    zCount,
    zRange,
    zScore,
  } as unknown as RedisClientType;
}

const baseConfig: RateLimiterConfig = {
  enabled: true,
  defaultLimit: { maxRequests: 5, windowSeconds: 60 },
  secret: 'secret',
  redisDatabase: 0,
  rules: [],
  exclusions: [],
};

function createEvent(overrides: Partial<H3Event> = {}): H3Event {
  return {
    path: '/api/test',
    method: 'GET',
    node: {
      req: {
        socket: { remoteAddress: '127.0.0.1' },
      },
    },
    ...overrides,
  } as H3Event;
}

describe('getSubnet', () => {
  it('extracts /24 prefix from IPv4', () => {
    expect(getSubnet('1.2.3.4')).toBe('1.2.3');
  });

  it('strips IPv4-mapped IPv6 prefix before extracting', () => {
    expect(getSubnet('::ffff:1.2.3.4')).toBe('1.2.3');
  });

  it('returns null for pure IPv6', () => {
    expect(getSubnet('2001:db8::1')).toBe(null);
  });

  it('returns null for unknown', () => {
    expect(getSubnet('unknown')).toBe(null);
  });
});

describe('checkRateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    getHeadersMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('bypasses rate limiting for excluded routes', async () => {
    const config: RateLimiterConfig = {
      ...baseConfig,
      exclusions: [{ route: '/api/community/*' }],
    };
    const event = createEvent({ path: '/api/community/k8s' });
    const redis = createRedisMock({ count: 0, oldestScore: null });
    getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

    const result = await checkRateLimit(event, config, redis);

    expect(result).toEqual({
      allowed: true,
      limit: Number.MAX_SAFE_INTEGER,
      remaining: Number.MAX_SAFE_INTEGER,
      resetIn: 0,
      current: 0,
    });
    expect(redis.zCount).not.toHaveBeenCalled();
  });

  it('applies matching rule limits and allows when within window', async () => {
    const config: RateLimiterConfig = {
      ...baseConfig,
      rules: [{ route: '/api/rule', methods: ['GET'], maxRequests: 3, windowSeconds: 30 }],
    };
    const event = createEvent({ path: '/api/rule', method: 'GET' });
    getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '192.168.1.5' });
    const now = Date.now();
    const windowSeconds = 30;
    const windowMs = windowSeconds * 1000;
    const oldestScore = now - windowMs + 5000; // 5s into the window

    const redis = createRedisMock({ count: 2, oldestScore });

    const result = await checkRateLimit(event, config, redis);

    const hashedIp = createHash('sha256').update(`192.168.1.5:${config.secret}`).digest('hex');
    const expectedKey = `ratelimit:GET:/api/rule:${hashedIp}`;

    expect(redis.zRemRangeByScore).toHaveBeenCalledWith(expectedKey, 0, now - windowMs);
    expect(redis.zAdd).toHaveBeenCalledWith(expectedKey, {
      score: now,
      value: expect.stringMatching(/^\d+-/),
    });
    expect(redis.zCount).toHaveBeenCalledWith(expectedKey, now - windowMs, now);

    expect(result.allowed).toBe(true);
    expect(result.limit).toBe(3);
    expect(result.remaining).toBe(1);
    expect(result.current).toBe(2);
    expect(result.resetIn).toBe(Math.ceil((oldestScore + windowMs - now) / 1000));
  });

  it('falls back to default limits and blocks when over the limit', async () => {
    const config: RateLimiterConfig = { ...baseConfig, rules: [] };
    const event = createEvent({ path: '/api/other', method: 'POST' });
    getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '203.0.113.10' });
    const now = Date.now();
    const windowSeconds = config.defaultLimit.windowSeconds;
    const windowMs = windowSeconds * 1000;
    const oldestScore = now - windowMs + 1000; // 1s into the window

    const redis = createRedisMock({ count: 10, oldestScore });

    const result = await checkRateLimit(event, config, redis);

    const hashedIp = createHash('sha256').update(`203.0.113.10:${config.secret}`).digest('hex');
    const expectedKey = `ratelimit:POST:/api/other:${hashedIp}`;

    expect(redis.zCount).toHaveBeenCalledWith(expectedKey, now - windowMs, now);
    expect(result.allowed).toBe(false);
    expect(result.limit).toBe(config.defaultLimit.maxRequests);
    expect(result.remaining).toBe(0);
    expect(result.current).toBe(10);
    expect(result.resetIn).toBe(Math.ceil((oldestScore + windowMs - now) / 1000));
  });

  describe('IP extraction', () => {
    async function expectKeyedOn(
      ip: string,
      headers: Record<string, string>,
      remoteAddress?: string,
    ) {
      const config = { ...baseConfig };
      const event = createEvent({
        path: '/api/test',
        method: 'GET',
        node: { req: { socket: { remoteAddress } } },
      } as Partial<H3Event>);
      getHeadersMock.mockReturnValue(headers);
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      await checkRateLimit(event, config, redis);

      const hashedIp = createHash('sha256').update(`${ip}:${config.secret}`).digest('hex');
      expect(redis.zRemRangeByScore).toHaveBeenCalledWith(
        `ratelimit:GET:/api/test:${hashedIp}`,
        expect.any(Number),
        expect.any(Number),
      );
    }

    it('uses cf-connecting-ip set by the edge', async () => {
      await expectKeyedOn('192.0.2.1', { 'cf-connecting-ip': ' 192.0.2.1 ' }, '10.0.10.5');
    });

    it('ignores client-settable forwarding headers', async () => {
      await expectKeyedOn(
        '10.0.10.5',
        {
          'x-forwarded-for': '203.0.113.45, 198.51.100.23',
          'x-real-ip': '198.51.100.23',
          'x-client-ip': '198.51.100.24',
        },
        '10.0.10.5',
      );
    });

    it('prefers cf-connecting-ip over a spoofed x-forwarded-for', async () => {
      await expectKeyedOn(
        '192.0.2.1',
        { 'x-forwarded-for': '203.0.113.45', 'cf-connecting-ip': '192.0.2.1' },
        '10.0.10.5',
      );
    });

    it('ignores a cf-connecting-ip that is not an IP address', async () => {
      await expectKeyedOn('10.0.10.5', { 'cf-connecting-ip': 'not-an-ip' }, '10.0.10.5');
    });

    it('accepts an IPv6 cf-connecting-ip', async () => {
      await expectKeyedOn('2001:db8::1', { 'cf-connecting-ip': '2001:db8::1' }, '10.0.10.5');
    });

    it('should strip IPv6 prefix from remoteAddress', async () => {
      await expectKeyedOn('192.168.1.1', {}, '::ffff:192.168.1.1');
    });

    it('should return unknown when no IP source is available', async () => {
      await expectKeyedOn('unknown', {}, undefined);
    });
  });

  describe('route matching', () => {
    it('should match exact routes', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(10); // Rule applied, not default (5)
    });

    it('should not match different routes', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/other', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Default limit, rule didn't match
    });

    it('should match wildcard at end', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/community/*', maxRequests: 15, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/community/k8s', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(15); // Wildcard rule matched
    });

    it('should match wildcard in middle', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/*/users', maxRequests: 20, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/v1/users', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(20); // Wildcard in middle matched
    });

    it('should match multiple wildcards', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/*/community/*/data', maxRequests: 25, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/v1/community/k8s/data', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(25); // Multiple wildcards matched
    });

    it('should not match when wildcard pattern fails', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/community/*', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Pattern didn't match, default used
    });

    it('should handle special regex characters in route (dots)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test.json', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test.json', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(10); // Dot handled correctly
    });

    it('should handle special regex characters (plus, dot)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test.json+1', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test.json+1', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(10); // Plus and dot handled
    });

    it('should handle special regex characters (parentheses, brackets)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test[0]', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test[0]', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(10); // Brackets handled correctly
    });

    it('should match root wildcard', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/*', maxRequests: 30, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/anything/here', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(30); // Root wildcard matched
    });
  });

  describe('rule matching', () => {
    it('should return default limit when no rules match', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/other', maxRequests: 10, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Default limit (no rule matched)
    });

    it('should return matching rule for exact path', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', maxRequests: 12, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(12); // Exact match rule applied
    });

    it('applies an exact rule and one bucket regardless of query string or trailing slash', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', maxRequests: 12, windowSeconds: 60 }],
      };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

      const keys: unknown[] = [];
      for (const path of ['/api/test', '/api/test?n=1', '/api/test/', '/api/test/?n=1']) {
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        const result = await checkRateLimit(createEvent({ path, method: 'GET' }), config, redis);
        expect(result.limit, path).toBe(12);
        keys.push((redis.zAdd as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
      }
      expect(new Set(keys).size).toBe(1);
    });

    it('pools every path a bucket rule matches into one budget per client', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/widget/*', maxRequests: 9, windowSeconds: 60, bucket: 'widget' }],
      };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

      const keys: unknown[] = [];
      for (const path of [
        '/api/widget/development/pull-requests?project=k8s',
        '/api/widget/development/pull-requests?project=envoy',
        '/api/widget/popularity/stars?project=k8s&junk=1',
      ]) {
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        const result = await checkRateLimit(createEvent({ path, method: 'GET' }), config, redis);
        expect(result.limit, path).toBe(9);
        keys.push((redis.zAdd as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
      }
      expect(new Set(keys).size).toBe(1);
      expect(keys[0]).toMatch(/^ratelimit:GET:bucket:widget:/);
    });

    it('keeps the subnet check per pathname for a bucket rule', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 100, windowSeconds: 60 },
        rules: [{ route: '/api/widget/*', maxRequests: 9, windowSeconds: 60, bucket: 'widget' }],
      };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      await checkRateLimit(createEvent({ path: '/api/widget/a/b', method: 'GET' }), config, redis);

      const keys = (redis.zAdd as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]);
      expect(keys[0]).toMatch(/^ratelimit:subnet:GET:\/api\/widget\/a\/b:/);
      expect(keys[1]).toMatch(/^ratelimit:GET:bucket:widget:/);
    });

    it('shares one bucket across query strings on a default-limit path', async () => {
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

      const keys: unknown[] = [];
      for (const path of [
        '/api/test?a=1',
        '/api/test?a=2',
        '/api/test/',
        '/API/Test',
        '/api/test#x',
      ]) {
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        await checkRateLimit(createEvent({ path, method: 'GET' }), baseConfig, redis);
        keys.push((redis.zAdd as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
      }
      expect(new Set(keys).size).toBe(1);
    });

    it('matches a mixed-case rule route against a lowercased request path', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/Mixed/*', maxRequests: 7, windowSeconds: 60 }],
      };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(
        createEvent({ path: '/api/mixed/x', method: 'GET' }),
        config,
        redis,
      );

      expect(result.limit).toBe(7);
    });

    it('matches the /api/report rule with a query string and blocks the 11th request', async () => {
      const { default: appConfig } = await import('../../setup/rate-limiter');
      const config: RateLimiterConfig = { ...appConfig, subnetLimit: undefined };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 11, oldestScore: Date.now() });

      const result = await checkRateLimit(
        createEvent({ path: '/api/report?x=11', method: 'POST' }),
        config,
        redis,
      );

      const hashedIp = createHash('sha256').update(`10.0.0.1:${config.secret}`).digest('hex');
      expect(redis.zAdd).toHaveBeenCalledWith(
        `ratelimit:POST:/api/report:${hashedIp}`,
        expect.anything(),
      );
      expect(result.limit).toBe(10);
      expect(result.allowed).toBe(false);
    });

    it('gives the image proxy one bucket per client whatever the url query', async () => {
      const { default: appConfig } = await import('../../setup/rate-limiter');
      const config: RateLimiterConfig = { ...appConfig, subnetLimit: undefined };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

      const keys: unknown[] = [];
      for (const url of ['https://a.example/x.png', 'https://a.example/x.png?v=2']) {
        const path = `/api/image-proxy?url=${encodeURIComponent(url)}`;
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        const result = await checkRateLimit(createEvent({ path, method: 'GET' }), config, redis);
        expect(result.limit).toBe(60);
        keys.push((redis.zAdd as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
      }
      expect(new Set(keys).size).toBe(1);
    });

    it('limits community list reads while community webhook posts stay exempt', async () => {
      const { default: appConfig } = await import('../../setup/rate-limiter');
      const config: RateLimiterConfig = { ...appConfig, subnetLimit: undefined };
      getHeadersMock.mockReturnValue({ 'x-real-ip': '10.0.0.1' });

      const list = createEvent({ path: '/api/community/list?projectSlug=k8s', method: 'GET' });
      const listResult = await checkRateLimit(
        list,
        config,
        createRedisMock({ count: 1, oldestScore: Date.now() }),
      );
      expect(listResult.limit).toBe(appConfig.defaultLimit.maxRequests);

      const keys: unknown[] = [];
      for (const path of ['/api/community/list?projectSlug=k8s', '/api/community/list?x=1']) {
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        await checkRateLimit(createEvent({ path, method: 'GET' }), config, redis);
        keys.push((redis.zAdd as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
      }
      expect(new Set(keys).size).toBe(1);

      const webhook = createEvent({ path: '/api/community/k8s', method: 'POST' });
      const webhookResult = await checkRateLimit(
        webhook,
        config,
        createRedisMock({ count: 1, oldestScore: Date.now() }),
      );
      expect(webhookResult.limit).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('should return matching rule with wildcard', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/community/*', maxRequests: 18, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/community/k8s', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(18); // Wildcard rule matched
    });

    it('should return first matching rule when multiple rules match', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [
          { route: '/api/*', maxRequests: 10, windowSeconds: 30 },
          { route: '/api/community/*', maxRequests: 20, windowSeconds: 60 },
        ],
      };
      const event = createEvent({ path: '/api/community/k8s', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(10); // First rule wins (priority order)
      expect(result.resetIn).toBeLessThanOrEqual(30); // Uses first rule's window
    });

    it('should match rule with method filter (matching method)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [
          { route: '/api/test', methods: ['GET', 'POST'], maxRequests: 15, windowSeconds: 60 },
        ],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(15); // Method matches, rule applied
    });

    it('should not match rule with method filter (non-matching method)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', methods: ['GET'], maxRequests: 15, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'POST' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Method doesn't match, default used
    });

    it('should match rule without method filter for any method', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', maxRequests: 22, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'DELETE' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(22); // No method filter, matches any method
    });

    it('should handle case-insensitive method matching', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        rules: [{ route: '/api/test', methods: ['GET'], maxRequests: 28, windowSeconds: 60 }],
      };
      const event = createEvent({ path: '/api/test', method: 'get' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(28); // Method normalized to uppercase
    });
  });

  describe('exclusions', () => {
    it('should not bypass when exclusions array is empty', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // No bypass, normal rate limiting
      expect(redis.zCount).toHaveBeenCalled(); // Redis operations performed
    });

    it('should bypass for exact route exclusion', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/health' }],
      };
      const event = createEvent({ path: '/api/health', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER);
      expect(redis.zCount).not.toHaveBeenCalled(); // No Redis calls
    });

    it('should bypass for an excluded route with a query string or trailing slash', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/health' }],
      };
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });

      for (const path of ['/api/health?x=1', '/api/health/']) {
        const redis = createRedisMock({ count: 1, oldestScore: Date.now() });
        const result = await checkRateLimit(createEvent({ path, method: 'GET' }), config, redis);
        expect(result.allowed, path).toBe(true);
        expect(redis.zCount).not.toHaveBeenCalled();
      }
    });

    it('should bypass for wildcard exclusion pattern', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/public/*' }],
      };
      const event = createEvent({ path: '/api/public/docs', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER);
      expect(redis.zCount).not.toHaveBeenCalled();
    });

    it('should not bypass for non-matching route', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/health' }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Normal rate limiting
      expect(redis.zCount).toHaveBeenCalled();
    });

    it('should bypass for method-specific exclusion (matching method)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/test', methods: ['GET'] }],
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER);
      expect(redis.zCount).not.toHaveBeenCalled();
    });

    it('should not bypass for method-specific exclusion (non-matching method)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/test', methods: ['GET'] }],
      };
      const event = createEvent({ path: '/api/test', method: 'POST' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.limit).toBe(5); // Method doesn't match, normal limiting
      expect(redis.zCount).toHaveBeenCalled();
    });

    it('should check multiple exclusions in order', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/health' }, { route: '/api/public/*' }],
      };
      const event = createEvent({ path: '/api/public/docs', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER); // Second exclusion matched
      expect(redis.zCount).not.toHaveBeenCalled();
    });

    it('should exclude all methods when method filter not specified', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        exclusions: [{ route: '/api/health' }], // No methods specified
      };
      const event = createEvent({ path: '/api/health', method: 'DELETE' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '10.0.0.1' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER); // Any method excluded
      expect(redis.zCount).not.toHaveBeenCalled();
    });
  });

  describe('subnet rate limiting', () => {
    it('allows request when both per-IP and per-subnet are under limit', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 100, windowSeconds: 60 },
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });
      // count=1 for both IP and subnet checks
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
    });

    it('blocks request when subnet limit is exceeded even if per-IP is fine', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 50, windowSeconds: 60 },
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });

      const now = Date.now();
      // IP count=1 (under per-IP limit of 5), subnet count=100 (over subnet limit of 50)
      const redis = {
        ...createRedisMock({ count: 1, oldestScore: now }),
      } as ReturnType<typeof createRedisMock>;
      let callCount = 0;
      (redis.zCount as ReturnType<typeof vi.fn>).mockImplementation(() => {
        callCount++;
        // First call is for subnet check (count=100), second is for IP check (count=1)
        return Promise.resolve(callCount === 1 ? 100 : 1);
      });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(false);
      expect(result.limit).toBe(50); // Subnet limit returned
    });

    it('blocks request when per-IP limit is exceeded (subnet passes first)', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 1000, windowSeconds: 60 },
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });
      // count=10 exceeds per-IP limit of 5
      const redis = createRedisMock({ count: 10, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(false);
      expect(result.limit).toBe(5); // Per-IP limit returned
    });

    it('uses subnet: key prefix for subnet Redis keys', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 100, windowSeconds: 60 },
      };
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      await checkRateLimit(event, config, redis);

      const hashedSubnet = createHash('sha256').update(`202.46.62:${config.secret}`).digest('hex');
      const expectedSubnetKey = `ratelimit:subnet:GET:/api/test:${hashedSubnet}`;
      expect(redis.zRemRangeByScore).toHaveBeenCalledWith(
        expectedSubnetKey,
        expect.any(Number),
        expect.any(Number),
      );
    });

    it('skips subnet check when subnetLimit is not configured', async () => {
      const config: RateLimiterConfig = { ...baseConfig }; // no subnetLimit
      const event = createEvent({ path: '/api/test', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      await checkRateLimit(event, config, redis);

      // Only one zCount call (IP check only, no subnet check)
      expect(redis.zCount).toHaveBeenCalledTimes(1);
    });

    it('skips subnet check for IPv6 addresses', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 100, windowSeconds: 60 },
      };
      const event = createEvent({
        path: '/api/test',
        method: 'GET',
        node: { req: { socket: { remoteAddress: '2001:db8::1' } } },
      } as Partial<H3Event>);
      getHeadersMock.mockReturnValue({});
      const redis = createRedisMock({ count: 1, oldestScore: Date.now() });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      // Only one zCount call — subnet check skipped for IPv6
      expect(redis.zCount).toHaveBeenCalledTimes(1);
    });

    it('bypasses subnet check for excluded routes', async () => {
      const config: RateLimiterConfig = {
        ...baseConfig,
        subnetLimit: { maxRequests: 100, windowSeconds: 60 },
        exclusions: [{ route: '/api/health' }],
      };
      const event = createEvent({ path: '/api/health', method: 'GET' });
      getHeadersMock.mockReturnValue({ 'cf-connecting-ip': '202.46.62.5' });
      const redis = createRedisMock({ count: 0, oldestScore: null });

      const result = await checkRateLimit(event, config, redis);

      expect(result.allowed).toBe(true);
      expect(result.limit).toBe(Number.MAX_SAFE_INTEGER);
      expect(redis.zCount).not.toHaveBeenCalled();
    });
  });
});
