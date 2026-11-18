import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { config } from './config.ts';

/**
 * Cloudflare sits in front of the origin (Cloud Run) as DNS proxy, TLS, WAF
 * and CDN. Two things must be true for that to be safe:
 *
 * 1. Requests that skip Cloudflare (hitting the *.run.app URL directly) are
 *    rejected: a Cloudflare Transform Rule adds `X-Origin-Auth`, and we require it.
 * 2. Rate limits key on the real visitor (CF-Connecting-IP), not on Cloudflare's
 *    edge IP; otherwise every user behind one edge shares a single quota.
 *    CF-Connecting-IP is trusted ONLY when (1) has been verified, since anyone
 *    can send that header straight to the origin.
 */

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function requireCloudflareOrigin(req: Request, res: Response, next: NextFunction) {
  const secret = config.cloudflare.originSecret;
  if (!secret) return next(); // not enforced (local dev / pre-Cloudflare staging)
  const provided = req.header('x-origin-auth') ?? '';
  if (provided && timingSafeEqualStr(provided, secret)) {
    (req as Request & { viaCloudflare?: boolean }).viaCloudflare = true;
    return next();
  }
  res.status(403).json({ error: 'Direct origin access is not allowed.' });
}

/** Real client IP for rate limiting and logs. */
export function clientIp(req: Request): string {
  const viaCf = (req as Request & { viaCloudflare?: boolean }).viaCloudflare;
  const cfIp = req.header('cf-connecting-ip');
  if (viaCf && cfIp) return cfIp;
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/** express-rate-limit key: IPv6 addresses are grouped by /56 to stop trivial rotation. */
export function rateLimitKey(req: Request): string {
  return ipKeyGenerator(clientIp(req));
}

/**
 * Cache policy Cloudflare will honour:
 *  - /assets/* are content-hashed by Vite: cache for a year, immutable.
 *  - index.html and SPA routes: always revalidate, so deploys go live at once.
 *  - /api/*: never cached (personal, signed or rate-limited responses).
 */
export function cacheHeaders(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  } else if (req.path.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
}
