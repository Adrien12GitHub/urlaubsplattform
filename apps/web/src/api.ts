import type { Language } from '@urlaub/domain';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (body as { error?: string } | null)?.error ?? response.statusText;
    throw new ApiError(response.status, message);
  }
  return body as T;
}

export interface Persona {
  login: string;
  displayName: string;
  globalRole: string | null;
}

export interface CurrentUser {
  id: string;
  login: string;
  displayName: string;
  globalRole: string | null;
  language: Language;
}

export const api = {
  personas: () => request<{ personas: Persona[] }>('/api/auth/personas').then((r) => r.personas),
  me: () => request<{ user: CurrentUser }>('/api/auth/me').then((r) => r.user),
  login: (login: string) => request('/api/auth/login', { method: 'POST', body: JSON.stringify({ login }) }),
  logout: () => request('/api/auth/logout', { method: 'POST', body: '{}' }),
};
