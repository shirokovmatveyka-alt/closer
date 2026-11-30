import type { Photo } from './types';
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export const errorMessage = (e: unknown) => e instanceof ApiError ? e.message : 'Связь прервалась. Попробуйте ещё раз';
export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  let response: Response;
  const form = data instanceof FormData;
  try {
    response = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', headers: data && !form ? { 'Content-Type': 'application/json' } : undefined,
      body: form ? data : data === undefined ? undefined : JSON.stringify(data),
    });
  } catch {
    throw new ApiError(0, 'Связь прервалась. Попробуйте ещё раз');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, typeof result.message === 'string' && response.status < 500 ? result.message : 'Сервис временно недоступен');
  return result as T;
}
export const q = encodeURIComponent;
export function upload(file: File, purpose: 'PROFILE' | 'MESSAGE') {
  const form = new FormData();
  form.append('file', file);
  return api<Photo>(`/media/${purpose}`, 'POST', form);
}
