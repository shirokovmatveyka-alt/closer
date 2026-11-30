import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { db, lock } from './db';
import { emitUser, revokeSockets } from './realtime';
import { isAdminOwner } from './session';

export async function deleteAccount(userId: string, moderation?: { actorId: string; reason: string }) {
  if (moderation?.actorId === userId) throw new ForbiddenException('Нельзя удалить собственный аккаунт из панели');
  const peers = await db.$transaction(async tx => {
    await lock(tx, `profile:${userId}`);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { telegramId: true } });
    if (!user) throw new NotFoundException('Аккаунт недоступен');
    if (moderation && isAdminOwner(user.telegramId)) throw new ForbiddenException('Нельзя удалить владельца');
    const participant = { OR: [{ aId: userId }, { bId: userId }] };
    const [assets, chats] = await Promise.all([
      tx.asset.findMany({ where: { OR: [{ ownerId: userId }, { attachment: { message: { conversation: participant } } }] }, select: { objectKey: true, id: true } }),
      tx.conversation.findMany({ where: participant, select: { aId: true, bId: true } }),
    ]);
    await tx.mediaDeletion.createMany({ data: assets.map(({ objectKey }) => ({ objectKey })), skipDuplicates: true });
    await tx.report.deleteMany({ where: { OR: [{ fromId: userId }, { toId: userId }] } });
    await tx.auditLog.updateMany({ where: { actorId: userId }, data: { actorId: null } });
    await tx.auditLog.updateMany({ where: { target: userId }, data: { target: null } });
    await tx.moderationAction.deleteMany({ where: { OR: [{ actorId: userId }, { subjectId: userId }] } });
    await tx.notification.deleteMany({ where: { sourceId: userId } });
    await tx.asset.deleteMany({ where: { id: { in: assets.map(asset => asset.id) } } });
    await tx.user.delete({ where: { id: userId } });
    if (moderation) await tx.auditLog.create({
      data: { actorId: moderation.actorId, action: 'DELETE_USER', target: userId, data: { reason: moderation.reason } },
    });
    return chats.map(v => v.aId === userId ? v.bId : v.aId);
  });
  revokeSockets(userId);
  peers.forEach(peer => emitUser(peer, 'refresh'));
}
