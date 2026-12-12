import type { NextFunction, Request, Response } from 'express';
import { PeerLinkErrorCode } from '@peerlink/shared';

/**
 * Sliding-window in-memory rate limiter keyed by client IP + route bucket.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxAttempts: number;
  bucket: string;
}) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.bucket}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= options.maxAttempts) {
      res.status(429).json({
        code: PeerLinkErrorCode.RATE_LIMITED,
        message: 'Too many room attempts. Please wait a moment and try again.'
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
