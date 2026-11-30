import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';

const identity = z.object({
  id: z.number().int().positive().safe(),
  first_name: z.string().max(256),
  last_name: z.string().max(256).optional(),
  username: z.string().regex(/^[A-Za-z0-9_]{4,32}$/).optional(),
  language_code: z.string().max(16).optional(),
  photo_url: z.url().optional(),
  allows_write_to_pm: z.boolean().optional(),
});

export function verifyInitData(raw: string, botToken: string, now = Date.now()) {
  if (!botToken) throw new UnauthorizedException('Вход через Telegram пока недоступен');
  const params = new URLSearchParams(raw);
  const unique = new Set(params.keys());
  const hash = params.get('hash') ?? '';
  if (unique.size !== [...params].length || !/^[0-9a-f]{64}$/.test(hash)) throw new UnauthorizedException('Некорректные данные Telegram');
  const date = Number(params.get('auth_date'));
  const age = now / 1000 - date;
  if (!Number.isSafeInteger(date) || age > 900 || age < -30) throw new UnauthorizedException('Срок входа истёк. Откройте приложение снова');
  params.delete('hash');
  const content = [...params].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, value]) => `${key}=${value}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', key).update(content).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw new UnauthorizedException('Некорректная подпись Telegram');
  try {
    return identity.parse(JSON.parse(params.get('user') ?? ''));
  } catch {
    throw new UnauthorizedException('Некорректный профиль Telegram');
  }
}

export function ageInYears(date: Date, now = new Date()) {
  const beforeBirthday = now.getUTCMonth() < date.getUTCMonth()
    || (now.getUTCMonth() === date.getUTCMonth() && now.getUTCDate() < date.getUTCDate());
  return now.getUTCFullYear() - date.getUTCFullYear() - Number(beforeBirthday);
}

export function yearCutoff(age: number, now = new Date()) {
  const lastOfMonth = new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), Math.min(now.getUTCDate(), lastOfMonth)));
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const generateSession = () => randomBytes(32).toString('base64url');
export const isBanned = (user: { banned: boolean; bannedUntil: Date | null }) => user.banned || (user.bannedUntil?.getTime() ?? 0) > Date.now();
export const pairOf = (a: string, b: string) => a < b ? { aId: a, bId: b } : { aId: b, bId: a };
export const pairWhere = (a: string, b: string) => ({ aId_bId: pairOf(a, b) });

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException(result.error.issues[0]?.message ?? 'Проверьте введённые данные');
  return result.data;
}
