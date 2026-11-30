import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { CreateBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { db, localAuth, lock } from './db';
import { allowedChat, chatMember } from './chat';
import { isBanned } from './security';
import type { Actor } from './session';
import { storageConfig } from './service-config';

const config = storageConfig();
const bucket = config.bucket ?? 'closer-media';
const s3 = new S3Client({
  region: config.region,
  endpoint: config.endpoint,
  forcePathStyle: config.pathStyle,
  credentials: config.credentials,
});
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const maxImageSize = 12 * 1024 * 1024;
const formatMime: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export async function storageHealth() {
  return s3.send(new HeadBucketCommand({ Bucket: bucket }));
}

export async function prepareStorage() {
  try {
    await storageHealth();
  } catch (error) {
    if (process.env.NODE_ENV === 'production' || (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode !== 404) throw error;
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

async function erase(key: string) {
  const response = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: [{ Key: key }, { Key: `${key}.thumb` }] } }));
  if (response.Errors?.length) throw new Error('Failed to delete media');
}

export async function storeImage(ownerId: string, purpose: 'PROFILE' | 'MESSAGE' | 'SUPPORT', buffer: Buffer, mime: string) {
  if (buffer.length > maxImageSize) throw new PayloadTooLargeException('Фото должно весить до 12 МБ');
  let original: Buffer, thumbnail: Buffer;
  try {
    const input = sharp(buffer, { limitInputPixels: 28_000_000, failOn: 'warning' });
    const meta = await input.metadata();
    if (!meta.format || formatMime[meta.format] !== mime || (meta.pages ?? 1) > 1) throw new Error('invalid image');
    [original, thumbnail] = await Promise.all([
      input.clone().rotate().resize({ width: 1500, height: 1800, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer(),
      input.clone().rotate().resize({ width: 360, height: 450, fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer(),
    ]);
  } catch {
    throw new BadRequestException('Загрузите обычную фотографию JPEG, PNG или WebP');
  }
  const objectKey = `images/${randomUUID()}.webp`;
  await db.mediaDeletion.create({ data: { objectKey, createdAt: new Date(Date.now() + 15 * 60_000) } });
  await Promise.all([
    s3.send(new PutObjectCommand({ Bucket: bucket, Key: objectKey, Body: original, ContentType: 'image/webp' })),
    s3.send(new PutObjectCommand({ Bucket: bucket, Key: `${objectKey}.thumb`, Body: thumbnail, ContentType: 'image/webp' })),
  ]);
  return db.$transaction(async tx => {
    await lock(tx, `profile:${ownerId}`);
    const owner = await tx.user.findUnique({ where: { id: ownerId } });
    if (!owner || isBanned(owner)) throw new NotFoundException('Аккаунт недоступен');
    const pending = await tx.asset.count({ where: { ownerId, photo: null, attachment: null, supportTicket: null } });
    if (pending >= 24) throw new BadRequestException('Удалите лишние черновики фотографий');
    const asset = await tx.asset.create({ data: { ownerId, objectKey, purpose } });
    await tx.mediaDeletion.delete({ where: { objectKey } });
    return { id: asset.id, url: `/api/media/${asset.id}`, thumbnail: `/api/media/${asset.id}?small=1` };
  });
}

export async function deleteDraft(ownerId: string, id: string) {
  return db.$transaction(async tx => {
    await lock(tx, `profile:${ownerId}`);
    const asset = await tx.asset.findFirst({ where: { id, ownerId, photo: null, attachment: null, supportTicket: null } });
    if (!asset) throw new NotFoundException('Черновик недоступен');
    const deleted = await tx.asset.deleteMany({ where: { id, photo: null, attachment: null, supportTicket: null } });
    if (!deleted.count) throw new NotFoundException('Черновик уже используется');
    await tx.mediaDeletion.create({ data: { objectKey: asset.objectKey } });
    return { ok: true };
  });
}

export async function openImage(actor: Actor, id: string, small: boolean, admin: boolean) {
  const asset = await db.asset.findUnique({
    where: { id },
    include: {
      owner: { include: { blocksSent: { where: { toId: actor.id } }, blocksReceived: { where: { fromId: actor.id } } } },
      photo: { include: { profile: true } }, attachment: { include: { message: true } },
    },
  });
  if (!asset) throw new NotFoundException('Фото недоступно');
  if (asset.attachment) {
    const message = asset.attachment.message;
    await allowedChat(db, actor.id, message.conversationId);
    const { clearedAt } = await chatMember(db, actor.id, message.conversationId);
    if (message.deletedAt || (clearedAt && message.createdAt <= clearedAt)) throw new NotFoundException('Фото недоступно');
  }
  if (admin && actor.role && asset.photo) {
    await db.auditLog.create({ data: { actorId: actor.id, action: 'VIEW_PHOTO', target: id } });
  } else if (asset.ownerId !== actor.id) {
    if (!await db.profile.findUnique({ where: { userId: actor.id }, select: { userId: true } })) throw new NotFoundException('Фото недоступно');
    if ((!localAuth && asset.owner.isTest) || isBanned(asset.owner) || asset.owner.blocksSent.length || asset.owner.blocksReceived.length) throw new NotFoundException('Фото недоступно');
    if (asset.photo) {
      const p = asset.photo.profile;
      if (p.hidden || p.paused || p.moderation !== 'APPROVED' || asset.photo.status !== 'APPROVED' || !asset.owner.telegramUsername) throw new NotFoundException('Фото недоступно');
    } else if (!asset.attachment) {
      throw new NotFoundException('Фото недоступно');
    }
  }
  return readObject(small ? `${asset.objectKey}.thumb` : asset.objectKey);
}

export async function openReportedImage(actor: Actor, reportId: string, assetId: string) {
  if (!actor.role) throw new NotFoundException('Фото недоступно');
  const report = await db.report.findUnique({ where: { id: reportId }, select: { evidence: true } });
  const included = Array.isArray(report?.evidence) && report.evidence.some(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    return Array.isArray(entry.photoIds) && entry.photoIds.includes(assetId);
  });
  const asset = included ? await db.asset.findFirst({ where: { id: assetId, attachment: { message: { deletedAt: null } } } }) : null;
  if (!asset) throw new NotFoundException('Фото недоступно');
  await db.auditLog.create({ data: { actorId: actor.id, action: 'VIEW_REPORT_PHOTO', target: reportId } });
  return readObject(`${asset.objectKey}.thumb`);
}

export async function openSupportImage(actor: Actor, ticketId: string) {
  const ticket = await db.supportTicket.findUnique({ where: { id: ticketId }, include: { asset: true } });
  if (!actor.role || !ticket?.asset) throw new NotFoundException('Скриншот недоступен');
  await db.auditLog.create({ data: { actorId: actor.id, action: 'VIEW_SUPPORT_PHOTO', target: ticketId } });
  return readObject(ticket.asset.objectKey);
}

async function readObject(key: string) {
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!object.Body) throw new NotFoundException('Фото недоступно');
  return object.Body.transformToByteArray();
}

export async function cleanupMedia() {
  const stale = await db.asset.findMany({
    where: { createdAt: { lt: new Date(Date.now() - 86_400_000) }, photo: null, attachment: null, supportTicket: null },
    take: 40,
  });
  for (const asset of stale) await db.$transaction(async tx => {
    await lock(tx, `profile:${asset.ownerId}`);
    const deleted = await tx.asset.deleteMany({ where: { id: asset.id, photo: null, attachment: null, supportTicket: null } });
    if (deleted.count) await tx.mediaDeletion.createMany({ data: [{ objectKey: asset.objectKey }], skipDuplicates: true });
  });
  const pending = await db.mediaDeletion.findMany({ where: { createdAt: { lte: new Date() } }, take: 50, orderBy: { createdAt: 'asc' } });
  for (const deletion of pending) {
    await erase(deletion.objectKey);
    await db.mediaDeletion.deleteMany({ where: { objectKey: deletion.objectKey } });
  }
}
