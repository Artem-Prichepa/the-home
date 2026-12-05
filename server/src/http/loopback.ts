import type { NextFunction, Request, Response } from 'express';
import { GameError } from '../engine/types';

/** The only peer addresses the developer tools answer: IPv4 and IPv6 loopback, and IPv4 loopback mapped into IPv6. */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackAddress(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}

/**
 * Guard of /api/dev/*: a request that does not come from this machine gets the same 404 as when the tools are off.
 * The address is the TCP peer of the socket, never a header (X-Forwarded-For and the like can be forged) and never
 * `req.ip` (it would follow headers if `trust proxy` were ever switched on).
 */
export function loopbackOnly(req: Request, _res: Response, next: NextFunction): void {
  next(isLoopbackAddress(req.socket.remoteAddress) ? undefined : new GameError('not_found', {}, 404));
}
