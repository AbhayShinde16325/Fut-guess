let sentryPromise: Promise<typeof import('@sentry/react')> | null = null;

export function initClientMonitoring(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
  if (!dsn || sentryPromise) return;

  sentryPromise = import('@sentry/react').then((Sentry) => {
    Sentry.init({
      dsn,
      environment: import.meta.env.MODE,
      tracesSampleRate: 0,
      beforeSend(event) {
        if (event.request) {
          event.request.url = event.request.url?.split('?')[0];
          delete event.request.query_string;
          delete event.request.data;
          if (event.request.headers) {
            delete event.request.headers.authorization;
            delete event.request.headers.cookie;
          }
        }
        delete event.user;
        return event;
      },
    });
    return Sentry;
  });
  void sentryPromise.catch(() => {
    sentryPromise = null;
  });
}

export function captureClientError(error: unknown, context?: Record<string, unknown>): void {
  initClientMonitoring();
  void sentryPromise?.then((Sentry) => {
    Sentry.captureException(error, context ? { extra: context } : undefined);
  });
}
