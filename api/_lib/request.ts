import type { VercelRequest } from '@vercel/node';
import { badRequest, HttpError } from './http.js';

const MAX_JSON_BODY_BYTES = 64 * 1024;

export async function readJsonBody<T>(req: VercelRequest): Promise<T> {
  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
  }

  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    throw new HttpError(413, 'payload_too_large', 'Request body is too large');
  }

  const body = req.body;
  if (body && typeof body === 'object') {
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'payload_too_large', 'Request body is too large');
    }
    return body as T;
  }
  if (typeof body === 'string') {
    if (!body.trim()) throw badRequest('invalid_json', 'Request body is required');
    if (Buffer.byteLength(body, 'utf8') > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, 'payload_too_large', 'Request body is too large');
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      throw badRequest('invalid_json', 'Invalid JSON body');
    }
  }
  throw badRequest('invalid_json', 'Request body is required');
}
