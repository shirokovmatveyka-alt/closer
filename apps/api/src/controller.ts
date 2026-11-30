import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res,
  UploadedFile, UseGuards, UseInterceptors, Injectable, type CanActivate, type ExecutionContext,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { privacy, rules, termsVersion } from '../../../config/catalog';
import { db, limit, localAuth, redis } from './db';
import { idSchema, messageSchema, preferencesSchema, profileSchema, reportSchema, settingsSchema } from './contracts';
import { parse, hashToken } from './security';
import { authenticate, beginSession, cookieName, sessionSeconds, tokenFromCookie, unlockAdmin, type Actor } from './session';
import * as profile from './profiles';
import * as relationship from './relationships';
import * as chat from './chat';
import * as media from './media';
import * as admin from './admin';
import * as support from './support';
import { deleteAccount } from './accounts';
import { revokeSockets } from './realtime';

type Authorized = Request & { actor: Actor };
const id = (value: string) => parse(idSchema, value);
const offset = (value: string | undefined) => parse(z.coerce.number().int().min(0).max(10000), value ?? 0);
const shortText = (max: number, min = 1) => z.string().trim().min(min).max(max);
const secure = process.env.NODE_ENV === 'production';
const sessionCookie = {
  path: '/', httpOnly: true, secure, partitioned: secure, sameSite: secure ? 'none' : 'lax',
} as const;

@Injectable()
class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Authorized>();
    req.actor = await authenticate(tokenFromCookie(req.headers.cookie));
    await limit(`api:${req.actor.id}`, 850, 60);
    return true;
  }
}

@Injectable()
class UploadGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Authorized>();
    await limit(`media:${req.actor.id}`, 25, 3600);
    return true;
  }
}

@Controller('api')
export class PublicController {
  @Get('health')
  async health() {
    await Promise.all([db.$queryRaw`SELECT 1`, redis.ping(), media.storageHealth()]);
    return { status: 'ok' };
  }

  @Get('legal')
  legal() { return { termsVersion, rules, privacy, localAuth, botUsername: process.env.BOT_USERNAME || null }; }

  @Post('auth')
  @HttpCode(200)
  async auth(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    await limit(`auth:${req.ip}`, 35, 60);
    const val = parse(z.object({
      initData: z.string().min(1).max(18000).optional(),
      devUser: z.enum(['sasha', 'alina', 'new', 'moderator']).optional(),
    }).refine(v => Boolean(v.initData) !== Boolean(v.devUser), 'Выберите способ входа'), body);
    const previous = tokenFromCookie(req.headers.cookie);
    const token = await beginSession(val.initData, val.devUser, previous);
    if (previous && previous !== token) await db.session.deleteMany({ where: { tokenHash: hashToken(previous) } });
    res.cookie(cookieName, token, { ...sessionCookie, maxAge: sessionSeconds * 1000 });
    return { ok: true };
  }
}

@Controller('api')
@UseGuards(SessionGuard)
export class ApiController {
  @Get('me') me(@Req() req: Authorized) { return profile.me(req.actor); }
  @Get('interests') interests() { return profile.interestsCatalog(); }
  @Get('summary') summary(@Req() req: Authorized) { return chat.chatSummary(req.actor.id); }

  @Post('logout') @HttpCode(200)
  async logout(@Req() req: Authorized, @Res({ passthrough: true }) res: Response) {
    await db.session.deleteMany({ where: { tokenHash: hashToken(tokenFromCookie(req.headers.cookie)!) } });
    revokeSockets(req.actor.id);
    res.clearCookie(cookieName, sessionCookie);
    return { ok: true };
  }

  @Delete('me')
  async deleteAccount(@Req() req: Authorized, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    parse(z.object({ confirm: z.literal(true) }), body);
    await deleteAccount(req.actor.id);
    res.clearCookie(cookieName, sessionCookie);
    return { ok: true };
  }

  @Put('profile')
  async saveProfile(@Req() req: Authorized, @Body() body: unknown) {
    await limit(`profile:${req.actor.id}`, 20, 60);
    return profile.saveProfile(req.actor, parse(profileSchema, body));
  }

  @Patch('profile')
  async profileStatus(@Req() req: Authorized, @Body() body: unknown) {
    const { available, ...fields } = parse(z.object({ hidden: z.boolean(), paused: z.boolean(), available: z.boolean(), mood: shortText(40, 0) }).partial(), body);
    const changed = await db.profile.updateMany({
      where: { userId: req.actor.id },
      data: { ...fields, availableUntil: available === undefined ? undefined : available ? new Date(Date.now() + 3600000) : null },
    });
    if (!changed.count) throw new ForbiddenException('Заполните анкету');
    return profile.me(req.actor);
  }

  @Put('preferences')
  preferences(@Req() req: Authorized, @Body() body: unknown) { return profile.savePreferences(req.actor.id, parse(preferencesSchema, body)); }

  @Patch('settings')
  async settings(@Req() req: Authorized, @Body() body: unknown) {
    const update = parse(settingsSchema, body);
    return db.userSettings.upsert({
      where: { userId: req.actor.id }, create: { userId: req.actor.id, notifications: [], ...update }, update,
    });
  }

  @Get('discover')
  discover(@Req() req: Authorized, @Query('mode') mode?: string, @Query('offset') page?: string) {
    return profile.discover(req.actor.id, parse(z.enum(['all', 'friends', 'shared']), mode ?? 'all'), offset(page));
  }

  @Get('profiles/:target')
  publicCard(@Req() req: Authorized, @Param('target') target: string) {
    return profile.publicCard(req.actor.id, id(target));
  }

  @Post('discover/undo') @HttpCode(200)
  undo(@Req() req: Authorized) { return relationship.undoPass(req.actor.id); }

  @Post('profiles/:target/reaction') @HttpCode(200)
  async reaction(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    await limit(`reactions:${req.actor.id}`, 90, 3600);
    return relationship.react(req.actor.id, id(target), parse(z.object({ action: z.enum(['like', 'pass']) }), body).action);
  }

  @Get('relationships/:mode')
  relationList(@Req() req: Authorized, @Param('mode') mode: string, @Query('offset') page?: string) {
    const view = parse(z.enum(['friends', 'incoming', 'outgoing', 'likes-in', 'likes-out', 'matches', 'new']), mode);
    return relationship.relationships(req.actor.id, view, offset(page));
  }

  @Post('profiles/:target/friend')
  async sendFriend(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    await limit(`friend:${req.actor.id}`, 20, 86400);
    return relationship.sendFriend(req.actor.id, id(target), parse(z.object({ greeting: shortText(240) }), body).greeting);
  }

  @Patch('friends/:requestId')
  answerFriend(@Req() req: Authorized, @Param('requestId') requestId: string, @Body() body: unknown) {
    return relationship.answerFriend(req.actor.id, id(requestId), parse(z.object({ accept: z.boolean() }), body).accept);
  }

  @Get('blocks')
  async blocks(@Req() req: Authorized, @Query('offset') page?: string) {
    const skip = offset(page);
    const rows = await db.block.findMany({
      where: { fromId: req.actor.id }, include: { to: { include: { profile: true } } },
      orderBy: { createdAt: 'desc' }, take: 25, skip,
    });
    return { items: rows.slice(0, 24).map(b => ({ id: b.toId, firstName: b.to.profile?.firstName ?? 'Пользователь' })), next: rows.length > 24 ? skip + 24 : null };
  }

  @Put('profiles/:target/block')
  block(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    return relationship.blockUser(req.actor.id, id(target), parse(z.object({ blocked: z.boolean() }), body).blocked);
  }

  @Post('profiles/:target/report')
  async report(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    await limit(`report:${req.actor.id}`, 8, 86400);
    return chat.reportUser(req.actor.id, id(target), parse(reportSchema, body));
  }

  @Post('media/:purpose')
  @UseGuards(UploadGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { files: 1, fileSize: media.maxImageSize, fields: 0 } }))
  async upload(@Req() req: Authorized, @UploadedFile() file: Express.Multer.File | undefined, @Param('purpose') purpose: string) {
    const kind = parse(z.enum(['PROFILE', 'MESSAGE', 'SUPPORT']), purpose);
    if (!file || !media.imageTypes.includes(file.mimetype)) throw new BadRequestException('Выберите фото JPEG, PNG или WebP');
    return media.storeImage(req.actor.id, kind, file.buffer, file.mimetype);
  }

  @Get('media/:assetId')
  async readMedia(@Req() req: Authorized, @Res() res: Response, @Param('assetId') assetId: string, @Query('small') small?: string, @Query('review') review?: string) {
    const bytes = await media.openImage(req.actor, id(assetId), small === '1', review === '1');
    res.set('Cache-Control', 'private, no-cache').type('image/webp').send(Buffer.from(bytes));
  }

  @Delete('media/:assetId')
  deleteMedia(@Req() req: Authorized, @Param('assetId') assetId: string) { return media.deleteDraft(req.actor.id, id(assetId)); }

  @Get('chats')
  chats(@Req() req: Authorized, @Query('search') search?: string, @Query('offset') page?: string) {
    return chat.conversations(req.actor.id, parse(shortText(80, 0), search ?? ''), offset(page));
  }

  @Get('chats/:cid/messages')
  messages(@Req() req: Authorized, @Param('cid') cid: string, @Query('cursor') cursor?: string) {
    return chat.history(req.actor.id, id(cid), cursor ? id(cursor) : undefined);
  }

  @Post('chats/:cid/messages')
  async message(@Req() req: Authorized, @Param('cid') cid: string, @Body() body: unknown) {
    await limit(`message:${req.actor.id}`, 55, 60);
    return chat.sendMessage(req.actor.id, id(cid), parse(messageSchema, body));
  }

  @Patch('chats/:cid/messages/:mid')
  edit(@Req() req: Authorized, @Param('cid') cid: string, @Param('mid') mid: string, @Body() body: unknown) {
    return chat.editMessage(req.actor.id, id(cid), id(mid), parse(z.object({ text: shortText(4000, 0) }), body).text);
  }

  @Delete('chats/:cid/messages/:mid')
  deleteMessage(@Req() req: Authorized, @Param('cid') cid: string, @Param('mid') mid: string) {
    return chat.editMessage(req.actor.id, id(cid), id(mid));
  }

  @Patch('chats/:cid/receipt')
  acknowledge(@Req() req: Authorized, @Param('cid') cid: string, @Body() body: unknown) {
    const value = parse(z.object({ messageId: idSchema, read: z.boolean() }), body);
    return chat.acknowledge(req.actor.id, id(cid), value.messageId, value.read);
  }

  @Get('chats/:cid')
  async chatOptions(@Req() req: Authorized, @Param('cid') cid: string) {
    const conversationId = id(cid);
    await chat.allowedChat(db, req.actor.id, conversationId);
    return db.conversationMember.findUniqueOrThrow({
      where: { userId_conversationId: { userId: req.actor.id, conversationId } }, select: { pinned: true, muted: true },
    });
  }

  @Patch('chats/:cid')
  chatSettings(@Req() req: Authorized, @Param('cid') cid: string, @Body() body: unknown) {
    return chat.changeChat(req.actor.id, id(cid), parse(z.object({ pinned: z.boolean(), muted: z.boolean() }).partial(), body));
  }

  @Delete('chats/:cid')
  deleteChat(@Req() req: Authorized, @Param('cid') cid: string) {
    return chat.clearChat(req.actor.id, id(cid));
  }

  @Get('chats/:cid/contact')
  contact(@Req() req: Authorized, @Param('cid') cid: string) { return chat.contacts(req.actor.id, id(cid)); }

  @Post('chats/:cid/contact') @HttpCode(200)
  async contactAction(@Req() req: Authorized, @Param('cid') cid: string, @Body() body: unknown) {
    await limit(`contact:${req.actor.id}`, 12, 3600);
    return chat.shareContact(req.actor.id, id(cid), parse(z.object({ action: z.enum(['request', 'accept', 'decline', 'revoke']) }), body).action);
  }

  @Get('support')
  support(@Req() req: Authorized) {
    return support.listTickets(req.actor.id);
  }

  @Post('support')
  async askSupport(@Req() req: Authorized, @Body() body: unknown) {
    await limit(`support:${req.actor.id}`, 5, 86400);
    return support.createTicket(req.actor.id, parse(z.object({
      text: shortText(2000, 5), kind: z.enum(['QUESTION', 'BUG', 'IDEA']).default('QUESTION'), assetId: idSchema.optional(),
    }), body));
  }
}

@Controller('api/admin')
@UseGuards(SessionGuard)
export class AdminController {
  @Post('unlock') @HttpCode(200)
  unlock(@Req() req: Authorized, @Body() body: unknown) {
    return unlockAdmin(req.actor, tokenFromCookie(req.headers.cookie)!, parse(z.object({ password: z.string().min(1).max(256) }), body).password);
  }
  @Get('support/:sid/media')
  async supportMedia(@Req() req: Authorized, @Param('sid') sid: string, @Res() res: Response) {
    admin.requireRole(req.actor);
    const bytes = await media.openSupportImage(req.actor, id(sid));
    res.set('Cache-Control', 'private, no-store').type('image/webp').send(Buffer.from(bytes));
  }
  @Delete('users/:target')
  async removeUser(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    admin.requireRole(req.actor, true);
    const value = parse(z.object({ confirm: z.literal(true), reason: shortText(500, 3) }), body);
    await deleteAccount(id(target), { actorId: req.actor.id, reason: value.reason });
    return { ok: true };
  }
  @Get('stats') stats(@Req() req: Authorized) { return admin.stats(req.actor); }
  @Get('users') users(@Req() req: Authorized, @Query('search') search?: string, @Query('offset') page?: string) {
    return admin.listAdminUsers(req.actor, parse(shortText(100, 0), search ?? ''), offset(page));
  }
  @Post('users/:target') @HttpCode(200)
  moderate(@Req() req: Authorized, @Param('target') target: string, @Body() body: unknown) {
    return admin.moderate(req.actor, id(target), parse(admin.moderationSchema, body));
  }
  @Get('reports/:rid')
  evidence(@Req() req: Authorized, @Param('rid') rid: string) { return admin.reportEvidence(req.actor, id(rid)); }
  @Get('reports/:rid/media/:assetId')
  async reportMedia(@Req() req: Authorized, @Param('rid') rid: string, @Param('assetId') assetId: string, @Res() res: Response) {
    admin.requireRole(req.actor);
    const bytes = await media.openReportedImage(req.actor, id(rid), id(assetId));
    res.set('Cache-Control', 'private, no-store').type('image/webp').send(Buffer.from(bytes));
  }
  @Patch('reports/:rid')
  resolve(@Req() req: Authorized, @Param('rid') rid: string, @Body() body: unknown) {
    return admin.resolveReport(req.actor, id(rid), parse(z.object({ state: z.enum(['RESOLVED', 'DISMISSED']) }), body).state);
  }
  @Patch('support/:sid')
  reply(@Req() req: Authorized, @Param('sid') sid: string, @Body() body: unknown) {
    return admin.replySupport(req.actor, id(sid), parse(z.object({ reply: shortText(2000) }), body).reply);
  }
  @Get(':view')
  page(@Req() req: Authorized, @Param('view') view: string, @Query('offset') page?: string) {
    return admin.adminPage(req.actor, parse(z.enum(['reports', 'support', 'audit', 'catalog', 'config']), view), offset(page));
  }
  @Put('catalog')
  async saveInterest(@Req() req: Authorized, @Body() body: unknown) {
    const result = await admin.saveInterest(req.actor, parse(z.object({
      id: z.string().regex(/^[a-z0-9-]{2,45}$/), label: shortText(50), emoji: shortText(12, 0), enabled: z.boolean(),
    }), body));
    await redis.del('closer:interests');
    return result;
  }
  @Put('config')
  setting(@Req() req: Authorized, @Body() body: unknown) {
    const v = parse(z.object({ key: z.literal('requireReview'), value: z.enum(['true', 'false']) }), body);
    return admin.saveAppSetting(req.actor, v.key, v.value);
  }
  @Post('announcement')
  async announcement(@Req() req: Authorized, @Body() body: unknown) {
    admin.requireRole(req.actor, true);
    await limit(`announce:${req.actor.id}`, 4, 86400);
    return admin.announce(req.actor, parse(z.object({ text: shortText(1000) }), body).text);
  }
}
