import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { db, lockPair, type Db } from './db';
import { card, eligibleUser, notBlocked, requirePair, userCardInclude, visibleProfile } from './profiles';
import { pairOf, pairWhere } from './security';
import { emitUser } from './realtime';

const texts: Record<string, string> = {
  LIKE: 'Твоей анкете поставили лайк 💜',
  FRIEND_REQUEST: 'Тебе предложили дружбу 🤝',
  MATCH: 'У вас взаимная симпатия 💜',
  MESSAGE: 'У тебя новое сообщение 💬',
  FRIEND_ACCEPT: 'Твоё предложение дружбы приняли ✨',
  SUPPORT: 'Поддержка ответила на твоё обращение',
};

export async function notice(tx: Db, userId: string, type: string, route: string, sourceId?: string, text?: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { canMessage: true, settings: true } });
  if (user?.canMessage && user.settings?.notifications.includes(type)) {
    await tx.notification.create({ data: { userId, type, route, text: text ?? texts[type], sourceId } });
  }
}

async function mutualConversation(tx: Db, id: string, target: string, kind: 'matched' | 'friendly') {
  return tx.conversation.upsert({
    where: pairWhere(id, target),
    create: { ...pairOf(id, target), [kind]: true, members: { create: [{ userId: id }, { userId: target }] } },
    update: { [kind]: true }, select: { id: true },
  });
}

export async function react(id: string, target: string, action: 'like' | 'pass') {
  const result = await db.$transaction(async tx => {
    await lockPair(tx, id, target);
    await requirePair(tx, id, target, true);
    const where = { fromId_toId: { fromId: id, toId: target } };
    if (action === 'pass') {
      if (!await tx.like.findUnique({ where })) {
        await tx.pass.upsert({ where, update: {}, create: { fromId: id, toId: target } });
      }
      return { matched: false };
    }
    await tx.pass.deleteMany({ where: { fromId: id, toId: target } });
    const [existing, reverse] = await Promise.all([
      tx.like.findUnique({ where }),
      tx.like.findUnique({ where: { fromId_toId: { fromId: target, toId: id } } }),
    ]);
    if (!existing) await tx.like.create({ data: { fromId: id, toId: target } });
    if (!reverse) {
      if (!existing) await notice(tx, target, 'LIKE', 'likes', id);
      return { matched: false };
    }
    const previous = await tx.match.findUnique({ where: pairWhere(id, target) });
    if (previous) return { matched: false, conversationId: (await tx.conversation.findUnique({ where: pairWhere(id, target) }))?.id };
    await tx.match.create({ data: pairOf(id, target) });
    const conversation = await mutualConversation(tx, id, target, 'matched');
    await notice(tx, id, 'MATCH', `chat_${conversation.id}`, target);
    await notice(tx, target, 'MATCH', `chat_${conversation.id}`, id);
    return { matched: true, conversationId: conversation.id };
  });
  if (action === 'like') {
    emitUser(target, 'refresh');
    emitUser(id, 'refresh');
    if (result.matched) emitUser(target, 'match', { peerId: id, conversationId: result.conversationId });
  }
  return result;
}

export async function undoPass(id: string) {
  return db.$transaction(async tx => {
    const last = await tx.pass.findFirst({ where: { fromId: id, createdAt: { gte: new Date(Date.now() - 86400000) } }, orderBy: { createdAt: 'desc' } });
    if (!last) throw new NotFoundException('Нет недавних пропущенных анкет');
    await lockPair(tx, id, last.toId);
    await requirePair(tx, id, last.toId, true);
    const deleted = await tx.pass.deleteMany({ where: { fromId: id, toId: last.toId } });
    if (!deleted.count) throw new ConflictException('Анкета уже возвращена');
    return { id: last.toId };
  });
}

export async function sendFriend(id: string, target: string, greeting: string) {
  const value = await db.$transaction(async tx => {
    await lockPair(tx, id, target);
    await requirePair(tx, id, target, true);
    const where = { fromId_toId: { fromId: id, toId: target } };
    const [existing, reverse, friendship] = await Promise.all([
      tx.friendRequest.findUnique({ where }),
      tx.friendRequest.findUnique({ where: { fromId_toId: { fromId: target, toId: id } } }),
      tx.friendship.findUnique({ where: pairWhere(id, target) }),
    ]);
    if (friendship) throw new ConflictException('Вы уже друзья');
    if (reverse?.status === 'PENDING') throw new ConflictException('У вас есть входящее предложение от этого человека');
    if (existing) throw new ConflictException('Предложение уже было отправлено');
    const request = await tx.friendRequest.create({ data: { fromId: id, toId: target, greeting } });
    await notice(tx, target, 'FRIEND_REQUEST', 'friends_incoming', id);
    return { id: request.id };
  });
  emitUser(target, 'refresh');
  return value;
}

export async function answerFriend(id: string, requestId: string, accept: boolean) {
  const target = await db.friendRequest.findFirst({ where: { id: requestId, toId: id }, select: { fromId: true } });
  if (!target) throw new NotFoundException('Предложение недоступно');
  const result = await db.$transaction(async tx => {
    await lockPair(tx, id, target.fromId);
    await requirePair(tx, id, target.fromId);
    const update = await tx.friendRequest.updateMany({ where: { id: requestId, toId: id, status: 'PENDING' }, data: { status: accept ? 'ACCEPTED' : 'DECLINED', respondedAt: new Date() } });
    if (!update.count) throw new ConflictException('Предложение уже обработано');
    if (!accept) return { accepted: false };
    await tx.friendship.upsert({ where: pairWhere(id, target.fromId), create: pairOf(id, target.fromId), update: {} });
    const chat = await mutualConversation(tx, id, target.fromId, 'friendly');
    await notice(tx, target.fromId, 'FRIEND_ACCEPT', `chat_${chat.id}`, id);
    return { accepted: true, conversationId: chat.id };
  });
  emitUser(target.fromId, 'refresh');
  emitUser(id, 'refresh');
  return result;
}

const pageSize = 24;
export async function relationships(id: string, mode: string, offset: number) {
  const visible = { ...notBlocked(id), ...eligibleUser(), profile: visibleProfile };
  const take = pageSize + 1;
  const orderBy = { createdAt: 'desc' as const };
  const tags = (await db.userInterest.findMany({ where: { userId: id } })).map(t => t.interestId);
  const withUser = { where: visible, include: userCardInclude };
  const options = { take, skip: offset, orderBy };
  let items;
  if (mode === 'friends' || mode === 'matches' || mode === 'new') {
    const settings = {
      ...options, where: {
        OR: [{ aId: id, b: visible }, { bId: id, a: visible }],
        ...(mode === 'new' ? { createdAt: { gte: new Date(Date.now() - 7 * 86400000) } } : {}),
      }, include: { a: { include: userCardInclude }, b: { include: userCardInclude } },
    };
    const rows = mode === 'friends' ? await db.friendship.findMany(settings) : await db.match.findMany(settings);
    items = rows.map(r => ({ id: r.id, profile: card(r.aId === id ? r.b : r.a, tags), createdAt: r.createdAt }));
  } else if (mode === 'incoming' || mode === 'outgoing') {
    const incoming = mode === 'incoming';
    const rows = await db.friendRequest.findMany({
      ...options, where: incoming ? { toId: id, status: 'PENDING', from: withUser.where } : { fromId: id, to: withUser.where },
      include: { from: { include: userCardInclude }, to: { include: userCardInclude } },
    });
    items = rows.map(r => ({ id: r.id, status: r.status, greeting: r.greeting, profile: card(incoming ? r.from : r.to, tags), createdAt: r.createdAt }));
  } else {
    const incoming = mode === 'likes-in';
    const rows = await db.like.findMany({
      ...options, where: incoming ? { toId: id, from: withUser.where } : { fromId: id, to: withUser.where },
      include: { from: { include: userCardInclude }, to: { include: userCardInclude } },
    });
    items = rows.map(r => ({ id: incoming ? r.fromId : r.toId, profile: card(incoming ? r.from : r.to, tags), createdAt: r.createdAt }));
  }
  return { items: items.slice(0, pageSize), next: items.length > pageSize ? offset + pageSize : null };
}

export async function blockUser(id: string, target: string, blocked: boolean) {
  if (id === target) throw new BadRequestException('Выберите другого пользователя');
  await db.$transaction(async tx => {
    await lockPair(tx, id, target);
    if (!await tx.user.findUnique({ where: { id: target }, select: { id: true } })) throw new NotFoundException('Пользователь недоступен');
    if (blocked) {
      await tx.block.upsert({ where: { fromId_toId: { fromId: id, toId: target } }, create: { fromId: id, toId: target }, update: {} });
      const chat = await tx.conversation.findUnique({ where: pairWhere(id, target), select: { id: true } });
      if (chat) await tx.contactSharingRequest.deleteMany({ where: { conversationId: chat.id } });
    } else {
      await tx.block.deleteMany({ where: { fromId: id, toId: target } });
    }
  });
  emitUser(id, 'visibility', { peerId: target });
  emitUser(target, 'visibility', { peerId: id });
  return { blocked };
}
