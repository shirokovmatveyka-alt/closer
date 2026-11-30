import { createHmac, timingSafeEqual } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { db, limit, localAuth, redis } from './db';
import { generateSession, hashToken, isBanned, verifyInitData } from './security';

export const devIds = { sasha: -910001n, alina: -910002n, new: -910099n, moderator: -910098n } as const;
export type DevAccount = keyof typeof devIds;
export type Actor = Awaited<ReturnType<typeof authenticate>>;
export const cookieName = 'closer_session';
export const sessionSeconds = 86_400;
const elevationSeconds = 1800;

export function isAdminOwner(telegramId: bigint) {
  const configured = process.env.ADMIN_TELEGRAM_ID?.trim();
  return Boolean(configured && configured === telegramId.toString());
}

function elevationKey(token: string, password: string) {
  return 'closer:admin:' + createHmac('sha256', password).update(token).digest('hex');
}

export async function unlockAdmin(actor: Actor, token: string, password: string) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!isAdminOwner(actor.telegramId) || !expected || expected.length < 12) throw new ForbiddenException('Доступ владельца не настроен');
  await limit(`admin-unlock:${actor.id}`, 8, 900);
  if (!timingSafeEqual(Buffer.from(hashToken(password), 'hex'), Buffer.from(hashToken(expected), 'hex'))) {
    throw new ForbiddenException('Неверный пароль панели');
  }
  await redis.set(elevationKey(token, expected), '1', 'EX', elevationSeconds);
  await db.auditLog.create({ data: { actorId: actor.id, action: 'UNLOCK_ADMIN' } });
  return { ok: true };
}

export function tokenFromCookie(cookie?: string) {
  return cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}

export async function authenticate(token?: string) {
  if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) throw new UnauthorizedException('Войдите через Telegram');
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { role: true } } },
  });
  if (!session || (session.user.isTest && !localAuth) || session.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException('Сессия истекла');
  if (isBanned(session.user)) throw new ForbiddenException('Доступ к аккаунту ограничен');
  const recent = await redis.set(`closer:active:${session.userId}`, '1', 'EX', 120, 'NX');
  if (recent) await db.user.updateMany({ where: { id: session.userId }, data: { activeAt: new Date() } });
  const user = session.user;
  const password = process.env.ADMIN_PASSWORD;
  if (isAdminOwner(user.telegramId)) {
    const elevated = password && password.length >= 12 && await redis.get(elevationKey(token, password));
    return { ...user, role: elevated ? { userId: user.id, role: 'ADMIN' } : null };
  }
  return { ...user, role: user.role?.role === 'MODERATOR' ? user.role : null };
}

export async function beginSession(initData: string | undefined, devUser: DevAccount | undefined, previous?: string) {
  let telegramId: bigint;
  let data: { firstName: string; lastName: string; telegramUsername: string | null; locale: string; telegramPhoto?: string | null; canMessage?: true; isTest?: true };
  if (initData) {
    const profile = verifyInitData(initData, process.env.BOT_TOKEN ?? '');
    const replay = await redis.set(`closer:init:${new URLSearchParams(initData).get('hash')}`, '1', 'EX', 960, 'NX');
    telegramId = BigInt(profile.id);
    if (!replay) {
      if (previous && (await authenticate(previous)).telegramId === telegramId) return previous;
      throw new UnauthorizedException('Откройте Mini App заново для входа');
    }
    data = {
      firstName: profile.first_name, lastName: profile.last_name ?? '',
      telegramUsername: profile.username ?? null, locale: profile.language_code ?? 'ru',
      telegramPhoto: profile.photo_url ?? null, canMessage: profile.allows_write_to_pm ? true : undefined,
    };
  } else {
    if (!localAuth || !devUser) throw new UnauthorizedException('Откройте Closer из Telegram');
    telegramId = devIds[devUser];
    data = { firstName: { sasha: 'Саша', alina: 'Алина', new: 'Вика', moderator: 'Модератор' }[devUser], lastName: '', telegramUsername: `closer_test_${devUser}`, locale: 'ru', isTest: true };
  }
  const user = await db.user.upsert({
    where: { telegramId }, create: { telegramId, ...data, settings: { create: { notifications: [] } } }, update: data,
  });
  if (isBanned(user)) throw new ForbiddenException('Доступ к аккаунту ограничен');
  if (!initData && devUser === 'moderator') {
    const role = 'MODERATOR';
    await db.adminRole.upsert({ where: { userId: user.id }, create: { userId: user.id, role }, update: { role } });
  }
  const token = generateSession();
  await db.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + sessionSeconds * 1000) } });
  return token;
}
