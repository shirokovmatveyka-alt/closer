import { ru } from './ru';

const dictionaries: Record<string, typeof ru> = { ru };

export function messages(locale?: string) {
  return dictionaries[locale?.toLowerCase().split(/[-_]/)[0] ?? 'ru'] ?? ru;
}
