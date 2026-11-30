import type { Photo } from './types';
export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const startupMessages: Record<string, string> = {
  DATABASE_URL: 'База пока не подключена. На Bothost нужно добавить DATABASE_URL из Neon → Postgres database.',
  DATABASE_URL_INVALID: 'Проверьте формат DATABASE_URL в настройках Bothost.',
  REDIS_URL: 'На Bothost нужно подключить Redis.',
  REDIS_URL_INVALID: 'В настройках Bothost указан некорректный адрес Redis.',
  UPSTASH_REDIS_REST_TOKEN: 'На Bothost не задан токен Upstash.',
  S3_BUCKET: 'На Bothost нужно указать имя бакета для фотографий.',
  S3_CREDENTIALS: 'На Bothost не хватает ключей от хранилища Neon.',
  PostgreSQL: 'Closer пока не подключился к PostgreSQL. Попробуйте позже.',
  PostgreSQLAuth: 'PostgreSQL отклонил подключение. Проверьте учётные данные в Bothost.',
  PostgreSQLRole: 'Для настройки базы Closer нужна роль PostgreSQL с правами на миграции.',
  PostgreSQLMigration: 'Closer пока не смог обновить структуру базы данных.',
  Redis: 'Closer пока не подключился к Redis. Попробуйте позже.',
  S3: 'Closer пока не подключился к хранилищу фотографий. Попробуйте позже.',
};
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
  if (!response.ok) {
    const diagnostic = response.status === 503 && typeof result?.waitingFor === 'string' && Object.hasOwn(startupMessages, result.waitingFor)
      ? startupMessages[result.waitingFor] : undefined;
    const safeMessage = response.status < 500 && typeof result?.message === 'string' ? result.message : undefined;
    throw new ApiError(response.status, diagnostic ?? safeMessage ?? 'Сервис временно недоступен');
  }
  return result as T;
}
export const q = encodeURIComponent;
export function upload(file: File, purpose: 'PROFILE' | 'MESSAGE' | 'SUPPORT') {
  const form = new FormData();
  form.append('file', file);
  return api<Photo>(`/media/${purpose}`, 'POST', form);
}
