// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { RateLimiterConfig } from '../server/types/rate-limiter';

/**
 * Rate limiter configuration
 *
 * Configuration for rate limiting rules here.
 * Rules are evaluated in order; the first matching rule wins.
 */
const defaultLimit = {
  maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_MAX_REQUESTS || '200'),
  windowSeconds: parseInt(process.env.NUXT_RATE_LIMITER_WINDOW_SECONDS || '60'),
};

const rateLimiterConfig: RateLimiterConfig = {
  // Enable or disable the rate limiter globally
  enabled: true,

  // Default rate limit for routes not matching any specific rule
  defaultLimit,

  // Secret used for hashing IPs for GDPR compliance
  secret: process.env.NUXT_RATE_LIMITER_SECRET || 'this is a random secret string for hashing ips',

  // Redis database number to use for rate limiting
  redisDatabase: parseInt(process.env.NUXT_RATE_LIMITER_REDIS_DB || '1', 10),

  // Route-specific rules
  rules: [
    {
      route: '/api/auth/*',
      methods: ['POST'],
      maxRequests: 5,
      windowSeconds: 60, // 5 login attempts per minute
    },
    {
      route: '/api/report',
      methods: ['POST'],
      maxRequests: 10,
      windowSeconds: 60, // 10 reports per minute
    },
    {
      route: '/api/report/docs-url-correction',
      methods: ['POST'],
      maxRequests: 5,
      windowSeconds: 60, // each request opens a public GitHub issue
    },
    {
      route: '/_og/*',
      // no methods: nuxt-og-image and the og-image middleware handle every method
      maxRequests: 10,
      windowSeconds: 60, // stricter than the default limit to blunt bot-driven OG image render load
      bucket: 'og-image', // one budget however the render params vary; Cloudflare serves cached images
      subnetMaxRequests: 200,
    },
    {
      route: '/api/community/list',
      methods: ['GET'],
      ...defaultLimit, // one bucket per client however the filters in the query vary
    },
    {
      route: '/api/image-proxy',
      methods: ['GET'],
      maxRequests: 60,
      windowSeconds: 60, // one bucket per client however the url query varies
    },
    {
      route: '/api/badge/*',
      methods: ['GET'],
      // README badges arrive through shared proxies such as GitHub's camo, so the ceiling stays high
      maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_BADGE_MAX_REQUESTS || '600'),
      windowSeconds: 60,
    },
    {
      route: '/api/project/*/overview/*',
      methods: ['GET'],
      maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_HEALTH_SCORE_MAX_REQUESTS || '300'),
      windowSeconds: 60,
      bucket: 'project-overview', // up to 13 Tinybird queries each; one budget across every slug
      subnetMaxRequests: 3000,
    },
    {
      route: '/api/organization-page/*',
      methods: ['GET', 'HEAD'],
      maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_ORGANIZATION_PAGE_MAX_REQUESTS || '300'),
      windowSeconds: 60,
      bucket: 'organization-page', // 6 calls per company page; one budget across every slug
      subnetMaxRequests: 3000,
    },
    {
      route: '/api/widget/*',
      methods: ['GET'],
      maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_WIDGET_MAX_REQUESTS || '1000'),
      windowSeconds: 60,
      bucket: 'widget', // one budget across every widget path and slug
      subnetMaxRequests: 10000, // a project page fires about 25 widget calls, so leave room for a busy NAT
    },
  ],

  // IPv4 /24 or IPv6 /48 rate limit — catches coordinated bot attacks from one subnet
  subnetLimit: {
    maxRequests: parseInt(process.env.NUXT_RATE_LIMITER_SUBNET_MAX_REQUESTS || '2000'),
    windowSeconds: parseInt(process.env.NUXT_RATE_LIMITER_SUBNET_WINDOW_SECONDS || '60'),
  },

  // Routes to exclude from rate limiting
  exclusions: [
    {
      // Auth0 posts every logout from a few shared egress IPs, which the auth rule would throttle.
      route: '/api/auth/backchannel-logout',
      methods: ['POST'],
    },
    {
      // Webhook deliveries only; reads like /api/community/list use the default limit.
      route: '/api/community/*',
      methods: ['POST'],
    },
  ],
};

export default rateLimiterConfig;
