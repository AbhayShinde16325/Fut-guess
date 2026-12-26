import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { ZodError } from 'zod';
import { logger } from './logger.js';
import { captureServerError } from './monitoring.js';

export class HttpError extends Error {
  status: number;
  code: string;
  retryAfterSeconds?: number;
  constructor(status: number, code: string, message: string, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const requestMetrics = new WeakMap<VercelResponse, { startedAt: number; route: string }>();

export function ensureRequestId(req: VercelRequest, res: VercelResponse): string {
  const supplied = req.headers['x-request-id'];
  const candidate = typeof supplied === 'string' ? supplied.trim() : '';
  const requestId = /^[a-zA-Z0-9._-]{8,100}$/.test(candidate) ? candidate : crypto.randomUUID();
  res.setHeader('x-request-id', requestId);
  requestMetrics.set(res, {
    startedAt: Date.now(),
    route: `${req.method ?? 'UNKNOWN'} ${(req.url ?? '/').split('?')[0]}`,
  });
  return requestId;
}

export function json<T>(res: VercelResponse, status: number, body: T): void {
  if (!res.getHeader('x-request-id')) res.setHeader('x-request-id', crypto.randomUUID());
  const requestId = res.getHeader('x-request-id');
  const payload = body && typeof body === 'object' ? { ...body, ...(requestId ? { requestId } : {}) } : body;
  const metric = requestMetrics.get(res);
  if (metric) {
    const durationMs = Date.now() - metric.startedAt;
    res.setHeader('Server-Timing', `api;dur=${durationMs}`);
    logger.info('api.response_completed', { requestId, route: metric.route, status, durationMs });
    requestMetrics.delete(res);
  }
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(payload));
}

export function ok<T>(res: VercelResponse, body: T): void {
  json(res, 200, body);
}

export function badRequest(code: string, message: string): HttpError {
  return new HttpError(400, code, message);
}
export function unauthorized(message = 'Unauthorized'): HttpError {
  return new HttpError(401, 'unauthorized', message);
}
export function forbidden(message = 'Forbidden'): HttpError {
  return new HttpError(403, 'forbidden', message);
}
export function notFound(message = 'Not found'): HttpError {
  return new HttpError(404, 'not_found', message);
}
export function conflict(code: string, message: string): HttpError {
  return new HttpError(409, code, message);
}

export function handleError(res: VercelResponse, err: unknown): void {
  if (!res.getHeader('x-request-id')) res.setHeader('x-request-id', crypto.randomUUID());
  if (err instanceof HttpError) {
    if (err.retryAfterSeconds) res.setHeader('Retry-After', String(err.retryAfterSeconds));
    logger.warn('api.request_failed', {
      requestId: res.getHeader('x-request-id'),
      status: err.status,
      code: err.code,
    });
    json(res, err.status, { error: err.message, code: err.code });
    return;
  }
  if (err instanceof ZodError) {
    const message = err.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    logger.warn('api.validation_failed', {
      requestId: res.getHeader('x-request-id'),
      status: 400,
      code: 'invalid_request',
      fields: err.issues.map((issue) => issue.path.join('.')),
    });
    json(res, 400, { error: message, code: 'invalid_request' });
    return;
  }
  const requestId = res.getHeader('x-request-id');
  logger.error('api.unhandled_error', { requestId, status: 500, code: 'internal_error' }, err);
  captureServerError(err, { source: 'api.unhandled_error', requestId });
  json(res, 500, { error: 'Internal server error', code: 'internal_error', requestId });
}

export function requireMethod(req: VercelRequest, methods: string[]): void {
  if (!req.method || !methods.includes(req.method)) {
    throw new HttpError(405, 'method_not_allowed', `Method ${req.method ?? 'unknown'} not allowed`);
  }
}

export function getString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}
