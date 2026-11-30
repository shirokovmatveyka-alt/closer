import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { db, type Db } from './db';
import { card, eligibleUser, userCardInclude } from './profiles';
import { revokeSockets, emitUser } from './realtime';
import { isAdminOwner, type Actor } from './session';

export function requireRole(actor: Actor, adminOnly = false) {
  if (!actor.role || (adminOnly && actor.role.role !== 'ADMIN')) throw new ForbiddenException('Недостаточно прав');
}

const audit = (tx: Db, actorId: string, action: string, target?: string, data?: { reason?: string; state?: string; count?: number }) =>
  tx.auditLog.create({ data: { actorId, action, target, data } });

export async function listAdminUsers(actor: Actor, search: string, offset: number) {
  requireRole(actor);
  const numeric = /^\d{1,16}$/.test(search) ? BigInt(search) : undefined;
  const users = await db.user.findMany({
    where: search ? { OR: [
      { id: search }, { telegramUsername: { contains: search.replace(/^@/, ''), mode: 'insensitive' } },
      ...(numeric !== undefined ? [{ telegramId: numeric }] : []),
    ] } : undefined,
    orderBy: { createdAt: 'desc' }, skip: offset, take: 25, include: { ...userCardInclude, role: true },
  });
  await audit(db, actor.id, 'VIEW_USERS');
  return {
    items: users.slice(0, 24).map(u => ({
      id: u.id, telegramId: u.telegramId.toString(), username: u.telegramUsername,
      name: [u.firstName, u.lastName].filter(Boolean).join(' '), banned: u.banned, bannedUntil: u.bannedUntil,
      role: u.role?.role, moderation: u.profile?.moderation,
      profile: card(u, [], true),
    })), next: users.length > 24 ? offset + 24 : null,
  };
}

export const moderationSchema = z.object({
  action: z.enum(['BAN', 'TEMP_BAN', 'UNBAN', 'APPROVE', 'REJECT', 'APPROVE_PHOTO', 'REJECT_PHOTO']),
  reason: z.string().trim().min(3).max(500),
  hours: z.number().int().min(1).max(8760).optional(),
  photoId: z.uuid().optional(),
});

export async function moderate(actor: Actor, target: string, value: z.output<typeof moderationSchema>) {
  requireRole(actor, value.action === 'BAN');
  if (actor.id === target) throw new BadRequestException('Нельзя модерировать собственную анкету');
  const result = await db.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: target }, include: { role: true } });
    if (!user) throw new NotFoundException('Аккаунт недоступен');
    if (isAdminOwner(user.telegramId) || (user.role?.role === 'MODERATOR' && actor.role?.role !== 'ADMIN')) throw new ForbiddenException('Нельзя модерировать эту роль');
    const { action, reason } = value;
    if (action === 'BAN' || action === 'TEMP_BAN' || action === 'UNBAN') {
      await tx.user.update({
        where: { id: target },
        data: { banned: action === 'BAN', bannedUntil: action === 'TEMP_BAN' ? new Date(Date.now() + (value.hours ?? 24) * 3600000) : null },
      });
    } else if (action === 'APPROVE' || action === 'REJECT') {
      const updated = await tx.profile.updateMany({ where: { userId: target }, data: { moderation: action === 'APPROVE' ? 'APPROVED' : 'REJECTED' } });
      if (!updated.count) throw new NotFoundException('Анкета недоступна');
    } else {
      if (!value.photoId) throw new BadRequestException('Выберите фотографию');
      const updated = await tx.photo.updateMany({ where: { assetId: value.photoId, profileId: target }, data: { status: action === 'APPROVE_PHOTO' ? 'APPROVED' : 'REJECTED' } });
      if (!updated.count) throw new NotFoundException('Фото недоступно');
    }
    await tx.moderationAction.create({ data: { actorId: actor.id, subjectId: target, action, reason } });
    await audit(tx, actor.id, action, value.photoId ?? target, { reason });
    return { ok: true };
  });
  if (['BAN', 'TEMP_BAN'].includes(value.action)) revokeSockets(target);
  else emitUser(target, 'refresh');
  return result;
}

export async function stats(actor: Actor) {
  requireRole(actor);
  const after = (days: number) => new Date(Date.now() - days * 86400000);
  const [users, completed, day, week, month, newUsers, likes, matches, requests, dialogs, reports] = await Promise.all([
    db.user.count(), db.profile.count(), db.user.count({ where: { activeAt: { gte: after(1) } } }),
    db.user.count({ where: { activeAt: { gte: after(7) } } }), db.user.count({ where: { activeAt: { gte: after(30) } } }),
    db.profile.count({ where: { completedAt: { gte: after(7) } } }), db.like.count(), db.match.count(),
    db.friendRequest.count(), db.conversation.count(), db.report.count(),
  ]);
  return { users: completed, day, week, month, newUsers, likes, matches, requests, dialogs, reports, conversion: users ? Math.round(completed / users * 100) : 0 };
}

export async function reportEvidence(actor: Actor, id: string) {
  requireRole(actor);
  return db.$transaction(async tx => {
    const report = await tx.report.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Жалоба недоступна');
    await audit(tx, actor.id, 'VIEW_REPORT_EVIDENCE', id);
    return report;
  });
}

export async function resolveReport(actor: Actor, id: string, state: 'RESOLVED' | 'DISMISSED') {
  requireRole(actor);
  return db.$transaction(async tx => {
    const change = await tx.report.updateMany({ where: { id, status: 'OPEN' }, data: { status: state } });
    if (!change.count) throw new NotFoundException('Жалоба уже обработана');
    await audit(tx, actor.id, 'RESOLVE_REPORT', id, { state });
    return { ok: true };
  });
}

export async function replySupport(actor: Actor, id: string, reply: string) {
  requireRole(actor);
  return db.$transaction(async tx => {
    const ticket = await tx.supportTicket.findUnique({ where: { id } });
    if (!ticket) throw new NotFoundException('Обращение недоступно');
    await tx.supportTicket.update({ where: { id }, data: { reply } });
    const user = await tx.user.findUnique({ where: { id: ticket.userId }, include: { settings: true } });
    if (user?.canMessage && user.settings?.notifications.includes('SUPPORT')) {
      await tx.notification.create({ data: { userId: user.id, type: 'SUPPORT', route: 'support', text: 'Поддержка ответила на твоё обращение' } });
    }
    await audit(tx, actor.id, 'REPLY_SUPPORT', id);
    return { ok: true };
  });
}

export async function saveInterest(actor: Actor, data: {id: string; label: string; emoji: string; enabled: boolean}) {
  requireRole(actor, true);
  const {id, ...update} = data;
  return db.$transaction(async tx => {
    const interest = await tx.interest.upsert({ where: { id }, create: data, update });
    await audit(tx, actor.id, 'SAVE_INTEREST', id);
    return interest;
  });
}

export async function saveAppSetting(actor: Actor, key: string, value: string) {
  requireRole(actor, true);
  return db.$transaction(async tx => {
    const setting = await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await audit(tx, actor.id, 'SAVE_APP_SETTING', key);
    return setting;
  });
}

export async function announce(actor: Actor, text: string) {
  requireRole(actor, true);
  return db.$transaction(async tx => {
    const count = await tx.$executeRaw`
      INSERT INTO "Notification" (id,"userId",type,route,text)
      SELECT gen_random_uuid()::text,u.id,'ANNOUNCEMENT','discover',${text}
      FROM "User" u JOIN "UserSettings" s ON s."userId"=u.id
      WHERE u."canMessage" AND NOT u.banned AND (u."bannedUntil" IS NULL OR u."bannedUntil"<=NOW())
      AND 'ANNOUNCEMENT'=ANY(s.notifications)
    `;
    await audit(tx, actor.id, 'ANNOUNCEMENT', undefined, { count });
    return { count };
  });
}

export async function adminPage(actor: Actor, view: string, offset: number) {
  requireRole(actor, ['audit', 'config'].includes(view));
  const page = { take: 25, skip: offset };
  const orderBy = { createdAt: 'desc' as const };
  if (view === 'config') return { items: await db.appSetting.findMany(), next: null };
  if (view === 'catalog') return { items: await db.interest.findMany({ ...page, orderBy: { label: 'asc' } }), next: null };
  if (view === 'support') await audit(db, actor.id, 'VIEW_SUPPORT_TICKETS');
  const rows = view === 'reports'
    ? await db.report.findMany({ ...page, orderBy, select: { id: true, status: true, reason: true, toId: true, createdAt: true } })
    : view === 'support' ? await db.supportTicket.findMany({ ...page, orderBy }) : await db.auditLog.findMany({ ...page, orderBy });
  return { items: rows.slice(0, 24), next: rows.length > 24 ? offset + 24 : null };
}
