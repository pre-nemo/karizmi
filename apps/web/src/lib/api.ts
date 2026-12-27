const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

let csrfTokenMemory = '';

export function setCsrfToken(token: string | null): void {
  csrfTokenMemory = token ?? '';
}

function readCsrfFromCookie(): string {
  const match = document.cookie.match(/(?:^|;\s*)karizmi_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : csrfTokenMemory;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { headers?: Record<string, string> } = {},
): Promise<T> {
  const url = path.startsWith('/api') ? path : `${API_BASE}${path}`;
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(options.headers || {}),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = readCsrfFromCookie();
    if (csrf) headers['x-csrf-token'] = csrf;
  }

  const res = await fetch(url, {
    ...options,
    method,
    credentials: 'include',
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj = typeof data === 'object' && data !== null && 'error' in data ? (data as { error: { code?: string; message?: string; details?: unknown } }).error : null;
    throw new ApiError(
      res.status,
      errObj?.code || 'REQUEST_FAILED',
      errObj?.message || 'Permintaan gagal diproses.',
      errObj?.details,
    );
  }
  return data as T;
}

export async function apiUploadFormData<T>(path: string, formData: FormData): Promise<T> {
  const url = path.startsWith('/api') ? path : `${API_BASE}${path}`;
  const headers: Record<string, string> = {};
  const csrf = readCsrfFromCookie();
  if (csrf) headers['x-csrf-token'] = csrf;

  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
  });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj =
      typeof data === 'object' && data !== null && 'error' in data
        ? (data as { error: { code?: string; message?: string; details?: unknown } }).error
        : null;
    throw new ApiError(
      res.status,
      errObj?.code || 'UPLOAD_FAILED',
      errObj?.message || 'Unggah berkas gagal diproses.',
      errObj?.details,
    );
  }
  return data as T;
}

export function getApiUrl(path: string): string {
  return path.startsWith('/api') ? path : `${API_BASE}${path}`;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
