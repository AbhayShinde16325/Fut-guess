type LogLevel = 'info' | 'warn' | 'error';

type LogFields = Record<string, unknown>;

const sensitiveField = /token|secret|authorization|cookie|password|api.?key|room.?code|roomid|player.?id|guest/i;
const sensitiveText = /bearer\s+[a-z0-9._~+/-]+=*|((?:guest)?token|secret|api[_-]?key)(\s*[:=]\s*)[^\s,;]+/gi;

function redact(value: unknown, field = ''): unknown {
  if (sensitiveField.test(field)) return '[REDACTED]';
  if (typeof value === 'string') return value.replace(sensitiveText, '$1$2$3[REDACTED]');
  if (Array.isArray(value)) return value.map((item) => redact(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, redact(item, key)]));
  }
  return value;
}

export function safeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: redact(err.message),
    };
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    return redact({
      name: typeof obj.name === 'string' ? obj.name : 'ErrorObject',
      message: typeof obj.message === 'string' ? obj.message : 'Non-standard error',
      code: obj.code,
      status: obj.status,
    }) as Record<string, unknown>;
  }
  return { message: 'Non-error value thrown' };
}

function write(level: LogLevel, event: string, fields: LogFields = {}): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...redact(fields) as LogFields,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  info(event: string, fields: LogFields = {}): void {
    write('info', event, fields);
  },
  warn(event: string, fields: LogFields = {}, err?: unknown): void {
    write('warn', event, {
      ...fields,
      ...(err ? { error: safeError(err) } : {}),
    });
  },
  error(event: string, fields: LogFields = {}, err?: unknown): void {
    write('error', event, {
      ...fields,
      ...(err ? { error: safeError(err) } : {}),
    });
  },
};
