import type { VercelRequest, VercelResponse } from '@vercel/node';
import { badRequest, handleError } from './http.js';

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

/** Dispatch consolidated API functions using the `?route=` query set by vercel.json rewrites. */
export function routeHandler(handlers: Record<string, Handler>) {
  return async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
    try {
      const raw = req.query?.route;
      const route = Array.isArray(raw) ? raw[0] : raw;
      const fn = route ? handlers[route] : undefined;
      if (!fn) {
        handleError(res, badRequest('invalid_route', 'Unknown API route'));
        return;
      }
      await fn(req, res);
    } catch (err) {
      handleError(res, err);
    }
  };
}
