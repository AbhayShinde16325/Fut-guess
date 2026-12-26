import * as Sentry from '@sentry/node';
import { logger } from './logger.js';

let initialized = false;

export function initMonitoring(): void {
  if (initialized) return;
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    if (process.env.NODE_ENV === 'production') logger.warn('monitoring.sentry_not_configured');
    return;
  }
  Sentry.init({
    dsn,
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request) {
        event.request.url = event.request.url?.split('?')[0];
        delete event.request.query_string;
        delete event.request.data;
        if (event.request.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
          delete event.request.headers['x-admin-secret'];
        }
      }
      delete event.user;
      return event;
    },
  });
  initialized = true;
}

export function captureServerError(error: unknown, context?: Record<string, unknown>): void {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return;
  initMonitoring();
  Sentry.captureException(error, context ? { extra: context } : undefined);
}
