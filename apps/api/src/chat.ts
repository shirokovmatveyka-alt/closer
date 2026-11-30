import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { messageSchema, reportSchema } from './contracts';
import { db, localAuth, lockPair, type Db } from './db';
import { card, eligibleUser, notBlocked, userCardInclude } from './profiles';
import { notice } from './relationships';
import { emitUser } from './realtime';

const messageInclude = {
  attachments: { select: { assetId: true } },
  replyTo: { select: { id: true, text: true, deletedAt: true, createdAt: true } },
} satisfies Prisma.MessageInclude;

function message(row: Prisma.MessageGetPayload<{ include: typeof messageInclude }>, clearedAt?: Date | null) {
  return {
    id: row.id, conversationId: row.conversationId, senderId: row.senderId, clientId: row.clientId,
    text: row.deletedAt ? '' : row.text, createdAt: row.createdAt, editedAt: row.editedAt, deletedAt: row.deletedAt,
    replyTo: row.replyTo && (!clearedAt || row.replyTo.createdAt > clearedAt) ? { id: row.replyTo.id, text: row.replyTo.deletedAt ? 'Сообщение удалено' : row.replyTo.text.slice(0, 160) || 'Фотография' } : null,
    attachments: row.deletedAt ? [] : row.attachments.map(({ assetId }) => ({ id: assetId, url: `/api/media/${assetId}` })),
  };
}

function chatWhere(id: string, conversationId?: string): Prisma.ConversationWhereInput {
  const peer = { ...eligibleUser(), ...notBlocked(id) };
  return {
    id: conversationId,
    OR: [{ aId: id, b: peer }, { bId: id, a: peer }],
    AND: { OR: [{ matched: true }, { friendly: true }] },
  };
}

export async function allowedChat(client: Db, userId: string, conversationId: string) {
  const chat = await client.conversation.findFirst({ where: chatWhere(userId, conversationId) });
  if (!chat) throw new NotFoundException('Диалог недоступен');
  return { ...chat, peerId: chat.aId === userId ? chat.bId : chat.aId };
}

async function withChat<T>(id: string, conversationId: string, run: (tx: Db, chat: Awaited<ReturnType<typeof allowedChat>>) => Promise<T>) {
  const base = await allowedChat(db, id, conversationId);
  return db.$transaction(async tx => {
    await lockPair(tx, id, base.peerId);
    const chat = await allowedChat(tx, id, conversationId);
    return run(tx, chat);
  });
}

export async function chatMember(client: Db, id: string, cid: string) {
  return client.conversationMember.findUniqueOrThrow({ where: { userId_conversationId: { userId: id, conversationId: cid } } });
}

export async function clearChat(id: string, cid: string) {
  await withChat(id, cid, async (tx, chat) => {
    const member = await chatMember(tx, id, cid);
    const latest = await tx.message.findFirst({ where: { conversationId: cid }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const cutoff = new Date(Math.max(+chat.updatedAt, +(latest?.createdAt ?? 0), +(member.clearedAt ?? 0)));
    await tx.conversationMember.update({
      where: { userId_conversationId: { userId: id, conversationId: cid } },
      data: { hidden: true, pinned: false, clearedAt: cutoff },
    });
    await tx.notification.deleteMany({ where: { userId: id, type: 'MESSAGE', route: `chat_${cid}`, sentAt: null } });
  });
  emitUser(id, 'chat-cleared', { conversationId: cid });
  emitUser(id, 'refresh');
  return { ok: true };
}

export async function conversations(id: string, search: string, offset: number) {
  const name = { contains: search, mode: 'insensitive' as const };
  const peer = search ? { OR: [{ firstName: name }, { lastName: name }] } : undefined;
  const where: Prisma.ConversationMemberWhereInput = {
    userId: id, hidden: false, conversation: {
      AND: [chatWhere(id), ...(peer ? [{ OR: [{ aId: id, b: { profile: peer } }, { bId: id, a: { profile: peer } }] }] : [])],
    },
  };
  const rows = await db.conversationMember.findMany({
    where, skip: offset, take: 25, orderBy: [{ pinned: 'desc' }, { conversation: { updatedAt: 'desc' } }, { conversationId: 'asc' }],
    include: { conversation: { include: {
      a: { include: userCardInclude }, b: { include: userCardInclude },
      messages: { take: 1, where: { deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: messageInclude },
    } } },
  });
  const items = await Promise.all(rows.slice(0, 24).map(async row => {
    const chat = row.conversation;
    const peer = chat.aId === id ? chat.b : chat.a;
    const candidate = chat.messages[0];
    const last = candidate && (!row.clearedAt || candidate.createdAt > row.clearedAt) ? candidate : undefined;
    const unreadAfter = Math.max(+(row.readAt ?? 0), +(row.clearedAt ?? 0));
    const unread = await db.message.count({
      where: { conversationId: chat.id, senderId: peer.id, deletedAt: null, ...(unreadAfter && { createdAt: { gt: new Date(unreadAfter) } }) },
    });
    return {
      id: chat.id, peer: card(peer), pinned: row.pinned, muted: row.muted, unread,
      last: last && { text: last.text || 'Фотография', createdAt: last.createdAt, mine: last.senderId === id },
      updatedAt: chat.updatedAt, matched: chat.matched, friendly: chat.friendly,
    };
  }));
  return { items, next: rows.length > 24 ? offset + 24 : null };
}

export async function chatSummary(id: string) {
  const [rows, incoming, likes] = await Promise.all([
    db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM "Message" m
      JOIN "ConversationMember" cm ON cm."conversationId"=m."conversationId" AND cm."userId"=${id}
      JOIN "User" u ON u.id=m."senderId"
      WHERE m."senderId"<>${id} AND m."deletedAt" IS NULL AND (cm."readAt" IS NULL OR m."createdAt">cm."readAt")
      AND (cm."clearedAt" IS NULL OR m."createdAt">cm."clearedAt")
      AND (${localAuth} OR NOT u."isTest") AND u.banned=false AND (u."bannedUntil" IS NULL OR u."bannedUntil"<=NOW())
      AND NOT EXISTS (SELECT 1 FROM "Block" b WHERE (b."fromId"=${id} AND b."toId"=u.id) OR (b."toId"=${id} AND b."fromId"=u.id))
    `,
    db.friendRequest.count({ where: { toId: id, status: 'PENDING', from: { ...eligibleUser(), ...notBlocked(id) } } }),
    db.like.count({ where: { toId: id, from: { ...eligibleUser(), ...notBlocked(id), likesReceived: { none: { fromId: id } } } } }),
  ]);
  return { unread: Number(rows[0]?.count ?? 0), incoming, likes };
}

export async function history(id: string, cid: string, cursor?: string) {
  const chat = await allowedChat(db, id, cid);
  const { clearedAt } = await chatMember(db, id, cid);
  const visible = { conversationId: cid, ...(clearedAt && { createdAt: { gt: clearedAt } }) };
  if (cursor && !await db.message.findFirst({ where: { id: cursor, ...visible }, select: { id: true } })) {
    throw new BadRequestException('Неверная страница');
  }
  const [rows, peer, receipt, selfTags] = await Promise.all([
    db.message.findMany({
      where: visible, include: messageInclude, take: 31,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    }),
    db.user.findUniqueOrThrow({ where: { id: chat.peerId }, include: userCardInclude }),
    db.conversationMember.findUnique({ where: { userId_conversationId: { userId: chat.peerId, conversationId: cid } } }),
    db.userInterest.findMany({ where: { userId: id } }),
  ]);
  return {
    items: rows.slice(0, 30).reverse().map(row => message(row, clearedAt)), next: rows.length > 30 ? rows[29].id : null, clearedAt,
    peer: card(peer, selfTags.map(t => t.interestId)),
    receipt: { readAt: receipt?.readAt, deliveredAt: receipt?.deliveredAt },
  };
}

export async function sendMessage(id: string, cid: string, input: z.output<typeof messageSchema>) {
  const { item, peer, peerItem } = await withChat(id, cid, async (tx, chat) => {
    const { clearedAt } = await chatMember(tx, id, cid);
    const existing = await tx.message.findUnique({ where: { senderId_clientId: { senderId: id, clientId: input.clientId } }, include: messageInclude });
    if (existing) {
      if (existing.conversationId !== cid) throw new ConflictException('Идентификатор сообщения уже использован');
      if (clearedAt && existing.createdAt <= clearedAt) throw new ConflictException('Сообщение уже удалено из истории');
      return { item: message(existing, clearedAt), peer: null, peerItem: null };
    }
    if (input.replyToId && !await tx.message.findFirst({ where: { id: input.replyToId, conversationId: cid, deletedAt: null, ...(clearedAt && { createdAt: { gt: clearedAt } }) } })) {
      throw new BadRequestException('Сообщение для ответа недоступно');
    }
    if (input.assetId && !await tx.asset.findFirst({ where: { id: input.assetId, ownerId: id, purpose: 'MESSAGE', attachment: null } })) {
      throw new BadRequestException('Фотография недоступна');
    }
    const recipient = await chatMember(tx, chat.peerId, cid);
    const row = await tx.message.create({
      data: { conversationId: cid, senderId: id, clientId: input.clientId, text: input.text, replyToId: input.replyToId,
        createdAt: new Date(Math.max(Date.now(), +chat.updatedAt + 1, +(clearedAt ?? 0) + 1, +(recipient.clearedAt ?? 0) + 1)),
        ...(input.assetId ? { attachments: { create: { assetId: input.assetId } } } : {}),
      }, include: messageInclude,
    });
    await tx.conversation.update({ where: { id: cid }, data: { updatedAt: row.createdAt } });
    await tx.conversationMember.updateMany({ where: { conversationId: cid, hidden: true }, data: { hidden: false } });
    if (!recipient.muted) await notice(tx, chat.peerId, 'MESSAGE', `chat_${cid}`, id);
    return { item: message(row, clearedAt), peer: chat.peerId, peerItem: message(row, recipient.clearedAt) };
  });
  if (peer) {
    emitUser(peer, 'message', peerItem);
    emitUser(id, 'message', item);
    emitUser(peer, 'refresh');
  }
  return item;
}

export async function editMessage(id: string, cid: string, mid: string, text?: string) {
  const result = await withChat(id, cid, async (tx, chat) => {
    const { clearedAt } = await chatMember(tx, id, cid);
    const existing = await tx.message.findFirst({ where: { id: mid, conversationId: cid, senderId: id, deletedAt: null, ...(clearedAt && { createdAt: { gt: clearedAt } }) }, include: { attachments: { include: { asset: true } } } });
    if (!existing) throw new NotFoundException('Сообщение недоступно');
    if (text === '' && !existing.attachments.length) throw new BadRequestException('Введите сообщение');
    const row = await tx.message.update({
      where: { id: mid }, data: text === undefined ? { deletedAt: new Date(), text: '' } : { text, editedAt: new Date() },
      include: messageInclude,
    });
    if (text === undefined && existing.attachments.length) {
      await tx.mediaDeletion.createMany({ data: existing.attachments.map(a => ({ objectKey: a.asset.objectKey })), skipDuplicates: true });
      await tx.asset.deleteMany({ where: { id: { in: existing.attachments.map(a => a.assetId) } } });
    }
    const recipient = await chatMember(tx, chat.peerId, cid);
    const peerItem = !recipient.clearedAt || row.createdAt > recipient.clearedAt ? message(row, recipient.clearedAt) : null;
    return { item: message(row, clearedAt), peer: chat.peerId, peerItem };
  });
  if (result.peerItem) emitUser(result.peer, 'message', result.peerItem);
  emitUser(id, 'message', result.item);
  emitUser(result.peer, 'refresh');
  return result.item;
}

export async function acknowledge(id: string, cid: string, mid: string, read: boolean) {
  const result = await withChat(id, cid, async (tx, chat) => {
    const { clearedAt } = await chatMember(tx, id, cid);
    const row = await tx.message.findFirst({ where: { id: mid, conversationId: cid, ...(clearedAt && { createdAt: { gt: clearedAt } }) }, select: { createdAt: true } });
    if (!row) throw new NotFoundException('Сообщение недоступно');
    const key = { userId: id, conversationId: cid };
    const move = (field: 'readAt' | 'deliveredAt') => tx.conversationMember.updateMany({
      where: { ...key, OR: [{ [field]: null }, { [field]: { lt: row.createdAt } }] }, data: { [field]: row.createdAt },
    });
    const delivered = await move('deliveredAt');
    const seen = read ? await move('readAt') : { count: 0 };
    if (!delivered.count && !seen.count) return null;
    const receipt = await tx.conversationMember.findUniqueOrThrow({ where: { userId_conversationId: key } });
    return { peerId: chat.peerId, receipt: { conversationId: cid, readAt: receipt.readAt, deliveredAt: receipt.deliveredAt } };
  });
  if (result) emitUser(result.peerId, 'receipt', result.receipt);
  return { ok: true };
}

export async function changeChat(id: string, cid: string, data: { pinned?: boolean; muted?: boolean }) {
  return withChat(id, cid, tx => tx.conversationMember.update({
    where: { userId_conversationId: { userId: id, conversationId: cid } }, data, select: { pinned: true, muted: true },
  }));
}

export async function contacts(id: string, cid: string) {
  const chat = await allowedChat(db, id, cid);
  const [peer, sharing] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: chat.peerId }, include: { settings: true } }),
    db.contactSharingRequest.findMany({ where: { conversationId: cid, status: { in: ['PENDING', 'ACCEPTED'] } } }),
  ]);
  const canView = sharing.some(s => s.status === 'ACCEPTED')
    || (peer.settings?.confirmContact === false && ((chat.matched && peer.settings.shareMatch) || (chat.friendly && peer.settings.shareFriend)));
  return {
    username: canView ? peer.telegramUsername : null,
    outgoing: sharing.some(s => s.requesterId === id && s.status === 'PENDING'),
    incoming: sharing.some(s => s.requesterId === chat.peerId && s.status === 'PENDING'),
    shared: sharing.some(s => s.status === 'ACCEPTED'),
  };
}

export async function shareContact(id: string, cid: string, action: 'request' | 'accept' | 'decline' | 'revoke') {
  const result = await withChat(id, cid, async (tx, chat) => {
    if (action !== 'revoke') {
      const users = await tx.user.findMany({ where: { id: { in: [id, chat.peerId] } }, select: { telegramUsername: true } });
      if (users.length !== 2 || users.some(user => !user.telegramUsername)) throw new BadRequestException('Для обмена обоим нужен актуальный username');
    }
    if (action === 'revoke') {
      await tx.contactSharingRequest.deleteMany({ where: { conversationId: cid } });
    } else if (action === 'request') {
      const incoming = await tx.contactSharingRequest.findFirst({ where: { conversationId: cid, requesterId: chat.peerId, status: 'PENDING' } });
      if (incoming) throw new ConflictException('Ответьте на входящий запрос');
      const accepted = await tx.contactSharingRequest.findFirst({ where: { conversationId: cid, status: 'ACCEPTED' } });
      if (!accepted) {
        await tx.contactSharingRequest.upsert({
          where: { conversationId_requesterId: { conversationId: cid, requesterId: id } },
          create: { conversationId: cid, requesterId: id }, update: { status: 'PENDING', createdAt: new Date() },
        });
      }
    } else {
      const updated = await tx.contactSharingRequest.updateMany({
        where: { conversationId: cid, requesterId: chat.peerId, status: 'PENDING' },
        data: { status: action === 'accept' ? 'ACCEPTED' : 'DECLINED' },
      });
      if (!updated.count) throw new ConflictException('Запрос уже обработан');
    }
    return chat.peerId;
  });
  emitUser(result, 'contact', { conversationId: cid });
  return contacts(id, cid);
}

export async function reportUser(id: string, target: string, data: z.output<typeof reportSchema>) {
  if (id === target) throw new BadRequestException('Выберите другого пользователя');
  return db.$transaction(async tx => {
    await lockPair(tx, id, target);
    const [sender, user] = await Promise.all([
      tx.profile.findUnique({ where: { userId: id } }),
      tx.user.findUnique({ where: { id: target }, include: { profile: true } }),
    ]);
    if (!sender) throw new ForbiddenException('Сначала заполните анкету');
    if (!user?.profile) throw new NotFoundException('Пользователь недоступен');
    const recent = await tx.report.findFirst({ where: { fromId: id, toId: target, reason: data.reason, createdAt: { gte: new Date(Date.now() - 86400000) } } });
    if (recent) throw new ConflictException('Такая жалоба уже отправлена');
    const membership = data.messageIds.length ? await tx.conversationMember.findFirst({
      where: { userId: id, conversation: { OR: [{ aId: id, bId: target }, { aId: target, bId: id }] } },
    }) : null;
    const messages = data.messageIds.length ? await tx.message.findMany({
      where: {
        id: { in: data.messageIds }, senderId: target, deletedAt: null,
        ...(membership?.clearedAt && { createdAt: { gt: membership.clearedAt } }),
        conversation: { OR: [{ aId: id, bId: target }, { aId: target, bId: id }] },
      },
      select: { text: true, createdAt: true, attachments: { select: { assetId: true } } },
    }) : [];
    if (messages.length !== new Set(data.messageIds).size) throw new ForbiddenException('Материалы жалобы недоступны');
    return tx.report.create({
      data: {
        fromId: id, toId: target, reason: data.reason, details: data.details, mail: { create: {} },
        evidence: messages.length ? messages.map(m => ({
          text: m.text, createdAt: m.createdAt.toISOString(), photoIds: m.attachments.map(a => a.assetId),
        })) : undefined,
      }, select: { id: true },
    });
  });
}
