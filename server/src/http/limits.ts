import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

/** A request budget per client IP: `max` requests within `windowMinutes` (numbers from balance.json `http`). */
export interface RateLimit {
  windowMinutes: number;
  max: number;
}

/**
 * Counts requests per client IP in memory (one server process, as on Render's single instance) and answers 429
 * `too_many_requests` in the usual error shape once the budget is spent; `RateLimit-*` headers tell the client when
 * it refills. Behind a proxy the IP comes from `trust proxy` (see createApp), never from a header the client sets.
 */
export function rateLimiter(limit: RateLimit): RequestHandler {
  return rateLimit({
    windowMs: limit.windowMinutes * 60_000,
    limit: limit.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json({ error: { code: 'too_many_requests', params: { retryAfterSeconds: Math.ceil(options.windowMs / 1000) } } });
    },
  });
}
