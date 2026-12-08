/**
 * Small fetch wrapper around the BestHire API.
 *
 * In development Vite proxies `/api` to http://localhost:4000 (see vite.config.ts),
 * so the default base URL works without CORS configuration. Set VITE_API_URL to
 * point at a deployed API instead.
 */

const API_BASE = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '');

export const AUTH_EXPIRED_EVENT = 'besthire:auth-expired';

let authToken: string | null = null;

/** Called by the auth provider so every request carries the current JWT. */
export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type Body = Record<string, unknown> | unknown[] | Blob | undefined;

export interface ApiRequestInit extends Omit<RequestInit, 'body'> {
  body?: Body;
}

export async function apiFetch<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const { body, headers, ...rest } = init;
  const finalHeaders = new Headers(headers);

  let requestBody: BodyInit | undefined;
  if (body instanceof Blob) {
    finalHeaders.set('Content-Type', body.type || 'application/octet-stream');
    requestBody = body;
  } else if (body !== undefined) {
    finalHeaders.set('Content-Type', 'application/json');
    requestBody = JSON.stringify(body);
  }
  if (authToken) finalHeaders.set('Authorization', `Bearer ${authToken}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: finalHeaders,
      body: requestBody,
    });
  } catch {
    throw new ApiError(
      'Cannot reach the BestHire API. Is the backend running on localhost:4000?',
      0,
    );
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 401 && authToken) {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    const details =
      payload && typeof payload === 'object' && 'details' in payload
        ? (payload as { details: unknown }).details
        : undefined;
    throw new ApiError(message, response.status, details);
  }

  return payload as T;
}

type QueryValue = string | number | boolean | null | undefined;

/** Appends only the defined query params, e.g. withQuery('/jobs', { search: 'go', page: 1 }). */
export function withQuery(path: string, params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}
