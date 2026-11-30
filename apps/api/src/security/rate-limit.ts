import type { FastifyReply, FastifyRequest } from 'fastify';

const MINUTE_MS = 60_000;

interface RateLimitRule {
  name: string;
  methods: readonly string[];
  pathPattern: RegExp;
  limit: number;
  windowMs: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitDecision {
  limited: boolean;
  retryAfterSeconds?: number;
  ruleName?: string;
}

export const rateLimitRules: readonly RateLimitRule[] = [
  {
    name: 'auth-login',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/auth\/login$/,
    limit: 30,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'password-reset-request',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/auth\/password-reset\/request$/,
    limit: 10,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'password-reset-confirm',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/auth\/password-reset\/confirm$/,
    limit: 20,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'password-change',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/auth\/password\/change$/,
    limit: 20,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'invitation-accept',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/auth\/invitations\/accept$/,
    limit: 20,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'admin-invitation-write',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/admin\/invitations(?:\/[^/]+\/resend)?$/,
    limit: 60,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'receipt-upload',
    methods: ['POST'],
    pathPattern: /^\/api\/v1\/receipt-uploads$/,
    limit: 100,
    windowMs: 15 * MINUTE_MS,
  },
  {
    name: 'receipt-replace',
    methods: ['PUT'],
    pathPattern: /^\/api\/v1\/contributions\/[^/]+\/receipt$/,
    limit: 100,
    windowMs: 15 * MINUTE_MS,
  },
];

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly rules: readonly RateLimitRule[] = rateLimitRules) {}

  consume(ipAddress: string, method: string, rawUrl: string, now = Date.now()): RateLimitDecision {
    const path = rawUrl.split('?')[0] ?? rawUrl;
    const normalizedMethod = method.toUpperCase();
    this.removeExpiredBuckets(now);

    for (const rule of this.rules) {
      if (!rule.methods.includes(normalizedMethod) || !rule.pathPattern.test(path)) {
        continue;
      }

      const key = `${rule.name}:${ipAddress}`;
      const existing = this.buckets.get(key);
      const bucket =
        existing && existing.resetAt > now ? existing : { count: 0, resetAt: now + rule.windowMs };

      bucket.count += 1;
      this.buckets.set(key, bucket);

      if (bucket.count > rule.limit) {
        return {
          limited: true,
          retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
          ruleName: rule.name,
        };
      }
    }

    return { limited: false };
  }

  private removeExpiredBuckets(now: number): void {
    if (this.buckets.size < 10_000) return;

    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

export function createRateLimitHook(limiter = new InMemoryRateLimiter()) {
  return async function rateLimitHook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const decision = limiter.consume(request.ip, request.method, request.raw.url ?? request.url);
    if (!decision.limited) return;

    await reply
      .code(429)
      .header('content-type', 'application/problem+json')
      .header('retry-after', String(decision.retryAfterSeconds ?? 60))
      .send({
        type: 'urn:problem:rate_limited',
        title: 'Too Many Requests',
        status: 429,
        code: 'rate_limited',
        detail: 'Too many requests',
      });
  };
}
