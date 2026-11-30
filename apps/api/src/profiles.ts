import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { interests, termsVersion } from '../../../config/catalog';
import { db, localAuth, lock, redis, type Db } from './db';
import { preferencesSchema, profileSchema } from './contracts';
import { ageInYears, isBanned, yearCutoff } from './security';
import { isAdminOwner, type Actor } from './session';

export const userCardInclude = {
  profile: { include: { photos: { orderBy: { position: 'asc' }, include: { asset: true } } } },
  interests: { where: { interest: { enabled: true } }, include: { interest: true } },
  settings: true,
} satisfies Prisma.UserInclude;
type CardUser = Prisma.UserGetPayload<{ include: typeof userCardInclude }>;
export const defaultPreferences = {
  minAge: 18, maxAge: 99, genders: [], city: '', country: '', goals: [],
  recent: false, photosOnly: true, friendsOnly: false, interestIds: [],
};
export const eligibleUser = (): Prisma.UserWhereInput => ({
  banned: false, ...(!localAuth && { isTest: false }), OR: [{ bannedUntil: null }, { bannedUntil: { lte: new Date() } }],
});
export const notBlocked = (id: string): Prisma.UserWhereInput => ({
  blocksSent: { none: { toId: id } }, blocksReceived: { none: { fromId: id } },
});
export const visibleProfile = { hidden: false, paused: false, moderation: 'APPROVED' } as const;

export function card(user: CardUser, common: string[] = [], own = false) {
  const p = user.profile;
  if (!p) return null;
  return {
    id: user.id, test: user.isTest, firstName: p.firstName, lastName: p.lastName, age: ageInYears(p.birthDate),
    city: p.city, country: p.country, gender: p.gender, goals: p.goals, traits: p.traits, bio: p.bio,
    mood: p.mood, format: p.format, available: (p.availableUntil?.getTime() ?? 0) > Date.now(),
    recentlyActive: Boolean(user.settings?.showActivity && Date.now() - user.activeAt.getTime() < 86400000),
    interests: user.interests.map(({ interest }) => ({ id: interest.id, label: interest.label, emoji: interest.emoji, common: common.includes(interest.id) })),
    photos: p.photos.filter(photo => own || photo.status === 'APPROVED').map(photo => ({
      id: photo.asset.id, url: `/api/media/${photo.asset.id}`, thumbnail: `/api/media/${photo.asset.id}?small=1`, status: photo.status,
    })),
  };
}

export async function interestsCatalog() {
  const cached = await redis.get('closer:interests');
  if (cached) return JSON.parse(cached);
  const catalog = await db.interest.findMany({ where: { enabled: true }, orderBy: { label: 'asc' } });
  await redis.set('closer:interests', JSON.stringify(catalog), 'EX', 300);
  return catalog;
}

export async function initCatalog() {
  await db.interest.createMany({ data: interests.map(([id, label, emoji]) => ({ id, label, emoji })), skipDuplicates: true });
}

export async function preferences(id: string) {
  const [value, tags] = await Promise.all([
    db.searchPreferences.findUnique({ where: { userId: id }, omit: { userId: true } }),
    db.searchInterest.findMany({ where: { userId: id, interest: { enabled: true } }, select: { interestId: true } }),
  ]);
  return value ? { ...value, interestIds: tags.map(tag => tag.interestId) } : defaultPreferences;
}

async function checkInterestIds(tx: Db, interestIds: string[]) {
  if (interestIds.length && await tx.interest.count({ where: { id: { in: interestIds }, enabled: true } }) !== interestIds.length) {
    throw new BadRequestException('Один из интересов больше недоступен');
  }
}

async function savePreferencesTx(tx: Db, userId: string, value: z.output<typeof preferencesSchema>) {
  const {interestIds, ...data} = value;
  await checkInterestIds(tx, interestIds);
  await tx.searchPreferences.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  await tx.searchInterest.deleteMany({ where: { userId } });
  await tx.searchInterest.createMany({ data: interestIds.map(interestId => ({ userId, interestId })) });
}

export async function savePreferences(userId: string, value: z.output<typeof preferencesSchema>) {
  await db.$transaction(async tx => {
    await lock(tx, `profile:${userId}`);
    await savePreferencesTx(tx, userId, value);
  });
  return preferences(userId);
}

export async function me(actor: Actor) {
  const [user, prefs, matches, friends, incoming] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: actor.id }, include: userCardInclude }),
    preferences(actor.id),
    db.match.count({ where: { OR: [{ aId: actor.id, b: notBlocked(actor.id) }, { bId: actor.id, a: notBlocked(actor.id) }] } }),
    db.friendship.count({ where: { OR: [{ aId: actor.id, b: notBlocked(actor.id) }, { bId: actor.id, a: notBlocked(actor.id) }] } }),
    db.friendRequest.count({ where: { toId: actor.id, status: 'PENDING', from: notBlocked(actor.id) } }),
  ]);
  const p = user.profile;
  return {
    id: user.id, firstName: user.firstName, lastName: user.lastName, locale: user.locale,
    username: user.telegramUsername, test: user.isTest, telegramPhoto: user.telegramPhoto, canMessage: user.canMessage, role: actor.role?.role ?? null, adminOwner: isAdminOwner(actor.telegramId),
    settings: user.settings, preferences: prefs, matches, friends, incoming, profile: p && {
      ...card(user, [], true)!, birthDate: p.birthDate.toISOString().slice(0, 10), hidden: p.hidden, paused: p.paused, moderation: p.moderation,
      completion: Math.round((6 + Number(Boolean(p.bio)) + Number(user.interests.length > 0) + Number(p.photos.length > 1) + Number(p.traits.length > 0)) * 10),
    },
  };
}

export async function saveProfile(actor: Actor, payload: z.output<typeof profileSchema>) {
  if (!actor.telegramUsername) throw new ForbiddenException('Добавьте username в Telegram и откройте приложение снова');
  const { birthDate, photoIds, interestIds, preferences: search, confirmedAdult, termsVersion: agreedVersion, ...fields } = payload;
  const date = new Date(birthDate + 'T00:00:00Z');
  const age = ageInYears(date);
  if (age < 18 || age > 120) throw new BadRequestException('Closer доступен пользователям от 18 лет. Проверьте дату рождения');
  await db.$transaction(async tx => {
    await lock(tx, `profile:${actor.id}`);
    const old = await tx.profile.findUnique({ where: { userId: actor.id }, include: { photos: { include: { asset: true } } } });
    if (!old && (!confirmedAdult || agreedVersion !== termsVersion)) throw new BadRequestException('Подтвердите возраст и примите правила');
    const assets = await tx.asset.findMany({ where: { id: { in: photoIds }, ownerId: actor.id, purpose: 'PROFILE' } });
    if (assets.length !== photoIds.length) throw new BadRequestException('Некоторые фотографии недоступны');
    await checkInterestIds(tx, interestIds);
    const review = await tx.appSetting.findUnique({ where: { key: 'requireReview' } });
    const moderation = old?.moderation === 'REJECTED' || (review?.value === 'true' && old?.moderation !== 'APPROVED') ? 'PENDING' : (old?.moderation ?? 'APPROVED');
    await tx.profile.upsert({
      where: { userId: actor.id },
      create: { userId: actor.id, birthDate: date, termsVersion, moderation, ...fields },
      update: { birthDate: date, moderation, ...fields },
    });
    const removed = old?.photos.filter(p => !photoIds.includes(p.assetId)) ?? [];
    if (removed.length) {
      await tx.mediaDeletion.createMany({ data: removed.map(photo => ({ objectKey: photo.asset.objectKey })), skipDuplicates: true });
      await tx.asset.deleteMany({ where: { id: { in: removed.map(photo => photo.assetId) } } });
    }
    for (const [position, assetId] of photoIds.entries()) {
      await tx.photo.upsert({
        where: { assetId }, update: { position },
        create: { profileId: actor.id, assetId, position, status: review?.value === 'true' ? 'PENDING' : 'APPROVED' },
      });
    }
    await tx.userInterest.deleteMany({ where: { userId: actor.id } });
    await tx.userInterest.createMany({ data: interestIds.map(interestId => ({ userId: actor.id, interestId })) });
    if (search) await savePreferencesTx(tx, actor.id, search);
  });
  return me(actor);
}

export async function discover(id: string, mode: 'all' | 'friends' | 'shared', offset: number) {
  const [prefs, self] = await Promise.all([
    preferences(id),
    db.user.findUniqueOrThrow({ where: { id }, include: userCardInclude }),
  ]);
  if (!self.profile || !self.telegramUsername) throw new ForbiddenException('Сначала заполните анкету');
  const shared = self.interests.map(v => v.interestId);
  if (mode === 'shared' && !shared.length) return [];
  const interestedIn = prefs.interestIds;
  const now = new Date();
  const extra = [
    ...(prefs.city ? [Prisma.sql`lower(p.city)=lower(${prefs.city})`] : []),
    ...(prefs.country ? [Prisma.sql`lower(p.country)=lower(${prefs.country})`] : []),
    ...(prefs.genders.length ? [Prisma.sql`p.gender IN (${Prisma.join(prefs.genders)})`] : []),
    ...(prefs.goals.length ? [Prisma.sql`p.goals && ARRAY[${Prisma.join(prefs.goals)}]::text[]`] : []),
    ...(mode === 'friends' || prefs.friendsOnly ? [Prisma.sql`'Дружба'=ANY(p.goals)`] : []),
    ...(prefs.recent ? [Prisma.sql`u."activeAt">=${new Date(now.getTime() - 86400000)} AND s."showActivity"`] : []),
    ...(prefs.photosOnly ? [Prisma.sql`EXISTS(SELECT 1 FROM "Photo" ph WHERE ph."profileId"=u.id AND ph.status='APPROVED')`] : []),
    ...(interestedIn.length ? [Prisma.sql`EXISTS(SELECT 1 FROM "UserInterest" ui WHERE ui."userId"=u.id AND ui."interestId" IN (${Prisma.join(interestedIn)}))`] : []),
    ...(mode === 'shared' ? [Prisma.sql`EXISTS(SELECT 1 FROM "UserInterest" ui WHERE ui."userId"=u.id AND ui."interestId" IN (${Prisma.join(shared)}))`] : []),
    ...(mode === 'friends' ? [Prisma.sql`NOT EXISTS(SELECT 1 FROM "FriendRequest" f WHERE (f."fromId"=${id} AND f."toId"=u.id) OR (f."fromId"=u.id AND f."toId"=${id} AND f.status IN ('ACCEPTED','PENDING')))`] : []),
    ...(!localAuth ? [Prisma.sql`NOT u."isTest"`] : []),
  ];
  const goals = self.profile.goals;
  const interestScore = shared.length ? Prisma.sql`(SELECT count(*) FROM "UserInterest" ui WHERE ui."userId"=u.id AND ui."interestId" IN (${Prisma.join(shared)}))*3` : Prisma.sql`0`;
  const goalScore = goals.length ? Prisma.sql`(SELECT count(*) FROM unnest(p.goals) AS goal WHERE goal IN (${Prisma.join(goals)}))*2` : Prisma.sql`0`;
  const ids = await db.$queryRaw<{id: string}[]>`
    SELECT u.id FROM "User" u JOIN "Profile" p ON p."userId"=u.id
    LEFT JOIN "UserSettings" s ON s."userId"=u.id
    WHERE u.id<>${id} AND u."telegramUsername" IS NOT NULL AND NOT u.banned AND (u."bannedUntil" IS NULL OR u."bannedUntil"<=${now})
    AND NOT p.hidden AND NOT p.paused AND p.moderation='APPROVED'
    AND p."birthDate"<=${yearCutoff(prefs.minAge)} AND p."birthDate">${yearCutoff(prefs.maxAge + 1)}
    AND NOT EXISTS(SELECT 1 FROM "Block" b WHERE (b."fromId"=${id} AND b."toId"=u.id) OR (b."fromId"=u.id AND b."toId"=${id}))
    AND NOT EXISTS(SELECT 1 FROM "Like" l WHERE l."fromId"=${id} AND l."toId"=u.id)
    AND NOT EXISTS(SELECT 1 FROM "Pass" ps WHERE ps."fromId"=${id} AND ps."toId"=u.id)
    ${extra.length ? Prisma.sql`AND ${Prisma.join(extra, ' AND ')}` : Prisma.empty}
    ORDER BY (${interestScore}+${goalScore}+CASE WHEN p."availableUntil">${now} THEN 1 ELSE 0 END) DESC, u."activeAt" DESC, u.id
    LIMIT 12 OFFSET ${offset}
  `;
  const users = await db.user.findMany({
    where: { id: { in: ids.map(v => v.id) }, ...eligibleUser(), ...notBlocked(id), profile: visibleProfile },
    include: userCardInclude,
  });
  const byId = new Map(users.map(user => [user.id, user]));
  return ids.flatMap(row => {
    const user = byId.get(row.id);
    return user ? [card(user, shared)!] : [];
  });
}

export async function publicCard(id: string, target: string) {
  const [user, tags, self] = await Promise.all([
    db.user.findFirst({ where: { id: target, telegramUsername: { not: null }, ...eligibleUser(), ...notBlocked(id), profile: visibleProfile }, include: userCardInclude }),
    db.userInterest.findMany({ where: { userId: id } }),
    db.profile.findUnique({ where: { userId: id }, select: { userId: true } }),
  ]);
  if (!self) throw new ForbiddenException('Сначала заполните анкету');
  if (!user) throw new NotFoundException('Анкета недоступна');
  return card(user, tags.map(t => t.interestId));
}

export async function requirePair(tx: Db, id: string, target: string, requireVisible = false) {
  if (id === target) throw new BadRequestException('Выберите другого пользователя');
  const [owner, peer] = await Promise.all([
    tx.user.findUnique({ where: { id }, include: { profile: true } }),
    tx.user.findFirst({
      where: { id: target, ...notBlocked(id), ...eligibleUser(), ...(requireVisible ? { telegramUsername: { not: null }, profile: visibleProfile } : {}) },
      include: { profile: true },
    }),
  ]);
  if (!owner?.profile || isBanned(owner)) throw new ForbiddenException('Сначала заполните анкету');
  if (!peer?.profile) throw new NotFoundException('Пользователь недоступен');
  if (requireVisible && !owner.telegramUsername) throw new ForbiddenException('Добавьте username в Telegram');
  return peer;
}
