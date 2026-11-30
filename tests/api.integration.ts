import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { io, type Socket } from 'socket.io-client';
import sharp from 'sharp';
import { fixtureToken, signedInitData } from './fixtures';
import { termsVersion } from '../config/catalog';

const port = process.env.TEST_API_PORT ?? '14000';
const origin = `http://localhost:${port}`;
const prefix = 'it' + randomInt(100000, 999999);
const adminTelegramId = randomInt(1_200_000_000_000, 1_300_000_000_000);
let child: ChildProcess;
let output = '';
type User = { cookie: string; id: string; username: string };
const users: User[] = [];

before(async () => {
  assert.notEqual(process.env.NODE_ENV, 'production');
  assert.equal(process.env.DEV_AUTH, 'true', 'Используйте изолированное окружение разработки');
  child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/main.ts'], {
    env: { ...process.env, NODE_ENV: 'test', TSX_TSCONFIG_PATH: 'apps/api/tsconfig.json', APP_URL: origin, PORT: port, BOT_TOKEN: fixtureToken, ADMIN_TELEGRAM_IDS: String(adminTelegramId) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', chunk => { output += chunk.toString(); });
  child.stderr?.on('data', chunk => { output += chunk.toString(); });
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) break;
    try { if ((await fetch(origin + '/api/health')).ok) return; } catch {}
    await delay(200);
  }
  throw new Error(output || 'Test API startup timed out');
});

after(async () => {
  if (!child) return;
  await Promise.allSettled(users.map(u => request('/me', u, 'DELETE', { confirm: true }, 200)));
  if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
});

async function request<T = any>(path: string, user?: User, method = 'GET', data?: unknown, status = 200) {
  const multipart = data instanceof FormData;
  const response = await fetch(origin + '/api' + path, {
    method, headers: { ...(user ? { cookie: user.cookie } : {}), ...(data && !multipart ? { 'content-type': 'application/json' } : {}) },
    body: multipart ? data : data === undefined ? undefined : JSON.stringify(data),
  });
  const type = response.headers.get('content-type');
  const body = (type?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer())) as T;
  assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(type?.includes('json') ? body : type)}`);
  return { body, response };
}

async function newUser(name: string, telegramId = randomInt(1_000_000_000_000, 1_100_000_000_000)) {
  const username = prefix + '_' + name.toLowerCase();
  const signed = signedInitData({ id: telegramId, first_name: name, username, language_code: 'ru', allows_write_to_pm: true });
  const { response } = await request('/auth', undefined, 'POST', { initData: signed });
  const cookie = response.headers.getSetCookie()[0].split(';')[0];
  assert.match(response.headers.getSetCookie()[0], /HttpOnly/);
  const u = { cookie, id: '', username };
  u.id = (await request('/me', u)).body.id;
  users.push(u);
  return { user: u, signed };
}

async function image(user: User, purpose: 'PROFILE' | 'MESSAGE' = 'PROFILE', invalid = false) {
  const jpeg = await sharp({ create: { width: 24, height: 32, channels: 3, background: '#8170dd' } }).jpeg().withMetadata().toBuffer();
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(jpeg)], { type: invalid ? 'image/png' : 'image/jpeg' }), invalid ? 'fake.png' : 'photo.jpg');
  return (await request(`/media/${purpose}`, user, 'POST', form, invalid ? 400 : 201)).body;
}

function profile(name: string, photoId: string) {
  return {
    firstName: name, lastName: 'Тест', birthDate: '1998-08-02', gender: 'Другое', city: prefix, country: 'Россия',
    goals: ['Дружба', 'Общение'], traits: ['Интроверт'], bio: 'Интеграционный сценарий', mood: '', format: 'Переписка',
    photoIds: [photoId], interestIds: ['music','walks'], confirmedAdult: true, termsVersion,
  };
}
function connectWatch(user: User): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(origin, { extraHeaders: { cookie: user.cookie, origin }, transports: ['websocket'], reconnection: false, timeout: 4500 });
    s.once('connect', () => resolve(s));
    s.once('connect_error', e => { s.disconnect(); reject(e); });
  });
}
function socketEvent(socket: Socket, event: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error(`Socket event missing: ${event}`)), 5000);
    socket.once(event, data => { clearTimeout(deadline); resolve(data); });
  });
}

test('Два пользователя проходят регистрацию, совпадают, переписываются и обмениваются контактами', async () => {
  await request('/me', undefined, 'GET', undefined, 401);
  await request('/auth', undefined, 'POST', { initData: 'auth_date=1&hash=bad' }, 401);
  const { user: a, signed } = await newUser('Alice');
  await request('/auth', undefined, 'POST', { initData: signed }, 401);
  await request('/auth', a, 'POST', { initData: signed });
  const { user: b } = await newUser('Boris');
  await request('/admin/users', a, 'GET', undefined, 403);
  await request('/discover', a, 'GET', undefined, 403);
  await image(a, 'PROFILE', true);
  const ap = await image(a);
  const bp = await image(b);
  await request(ap.url.slice(4), b, 'GET', undefined, 404);

  const p = profile('Алиса', ap.id);
  await request('/profile', a, 'PUT', { ...p, birthDate: '2020-08-02' }, 400);
  await request('/profile', a, 'PUT', { ...p, confirmedAdult: undefined }, 400);
  await request('/profile', a, 'PUT', { ...p, photoIds: [bp.id] }, 400);
  await request('/profile', a, 'PUT', p);
  const registration = await request('/profile', b, 'PUT', profile('Борис', bp.id));
  assert.equal(registration.body.profile.firstName, 'Борис');
  const edit = await request('/profile', a, 'PUT', { ...p, bio: 'Обновлённая анкета' });
  assert.equal(edit.body.profile.bio, 'Обновлённая анкета');
  const emittedBytes = (await request(ap.url.slice(4), b)).body;
  const decoded = await sharp(emittedBytes).metadata();
  assert.equal(decoded.format, 'webp');
  assert.equal(decoded.exif, undefined);
  const published = (await request(`/profiles/${b.id}`, a)).body;
  assert(!JSON.stringify(published).includes(b.username));
  assert(!('telegramId' in published));
  await request('/preferences', a, 'PUT', {
    minAge: 18, maxAge: 99, genders: [], city: prefix, country: '', goals: ['Дружба'], interestIds: ['music'],
    recent: false, photosOnly: true, friendsOnly: false,
  });
  assert.deepEqual((await request('/discover', a)).body.map((p: { id: string }) => p.id), [b.id]);
  await request(`/profiles/${b.id}/reaction`, a, 'POST', { action: 'pass' });
  assert.deepEqual((await request('/discover', a)).body, []);
  await request('/discover/undo', a, 'POST');
  assert.equal((await request('/discover', a)).body[0].id, b.id);
  assert.deepEqual((await request('/chats', a)).body.items, []);
  await request(`/chats/${randomUUID()}/messages`, a, 'POST', { clientId: randomUUID(), text: 'Первое' }, 404);

  const sendLike = (actor: User, target: User) => request(`/profiles/${target.id}/reaction`, actor, 'POST', { action: 'like' });
  const reactions = await Promise.all([sendLike(a, b), sendLike(b, a), sendLike(a, b), sendLike(b, a)]);
  assert.equal(reactions.filter(r => r.body.matched).length, 1);
  const cid: string = reactions.find(r => r.body.matched)!.body.conversationId;
  assert.deepEqual((await request('/chats', a)).body.items.map((item: { id: string }) => item.id), [cid]);
  assert.equal((await request('/relationships/matches', b)).body.items.length, 1);
  await request(`/chats/${cid}/contact`, a, 'POST', { action: 'accept' }, 409);
  assert.equal((await request(`/chats/${cid}/contact`, a)).body.username, null);

  const sockA = await connectWatch(a);
  const sockB = await connectWatch(b);
  try {
    const typing = socketEvent(sockA, 'typing');
    sockB.emit('typing', cid);
    assert.equal((await typing).conversationId, cid);
    const messageReceived = socketEvent(sockB, 'message');
    const body = { text: 'Привет! 😊', clientId: randomUUID() };
    const sent = (await request(`/chats/${cid}/messages`, a, 'POST', body, 201)).body;
    assert.equal((await messageReceived).id, sent.id);
    assert.equal((await request(`/chats/${cid}/messages`, a, 'POST', body, 201)).body.id, sent.id);
    assert.equal((await request('/summary', b)).body.unread, 1);
    await request(`/chats/${cid}/messages/${sent.id}`, b, 'PATCH', { text: 'не моя правка' }, 404);
    await request(`/chats/${cid}/messages/${sent.id}`, a, 'PATCH', { text: 'Привет, Борис!' });
    const receipt = socketEvent(sockA, 'receipt');
    await request(`/chats/${cid}/receipt`, b, 'PATCH', { messageId: sent.id, read: true });
    assert((await receipt).readAt);
    assert.equal((await request('/summary', b)).body.unread, 0);
    const photo = await image(b, 'MESSAGE');
    const reply = (await request(`/chats/${cid}/messages`, b, 'POST', { clientId: randomUUID(), text: '', replyToId: sent.id, assetId: photo.id }, 201)).body;
    assert.equal(reply.replyTo.text, 'Привет, Борис!');
    await request(photo.url.slice(4), a);
    await request(`/chats/${cid}`, b, 'PATCH', { pinned: true, muted: true });
    const chats = (await request('/chats?search=Алис', b)).body.items;
    assert.equal(chats[0].pinned, true);
    await request(`/profiles/${b.id}/report`, a, 'POST', { reason: 'Спам', details: '', messageIds: [reply.id] }, 201);
    await request(`/chats/${cid}/messages/${reply.id}`, b, 'DELETE');
    await request(photo.url.slice(4), a, 'GET', undefined, 404);
    await request(`/chats/${cid}/contact`, a, 'POST', { action: 'request' });
    assert.equal((await request(`/chats/${cid}/contact`, b)).body.username, null);
    assert.equal((await request(`/chats/${cid}/contact`, b, 'POST', { action: 'accept' })).body.username, a.username);
    assert.equal((await request(`/chats/${cid}/contact`, a)).body.username, b.username);
    const blocked = socketEvent(sockB, 'visibility');
    await request(`/profiles/${b.id}/block`, a, 'PUT', { blocked: true });
    assert.equal((await blocked).peerId, a.id);
    await request(`/profiles/${a.id}`, b, 'GET', undefined, 404);
    await request(`/chats/${cid}/messages`, b, 'GET', undefined, 404);
    await request(`/chats/${cid}/contact`, b, 'GET', undefined, 404);
    await request(ap.url.slice(4), b, 'GET', undefined, 404);
    assert.deepEqual((await request('/chats', b)).body.items, []);
    await request('/me', a, 'DELETE', { confirm: true });
    await request('/me', a, 'GET', undefined, 401);
  } finally { sockA.disconnect(); sockB.disconnect(); }
});

test('Дружба открывает один диалог и отдельное согласие на Telegram', async () => {
  const { user: a } = await newUser('Carol');
  const { user: b } = await newUser('Denis');
  await request('/profile', a, 'PUT', profile('Карина', (await image(a)).id));
  await request('/profile', b, 'PUT', profile('Денис', (await image(b)).id));
  const greeting = { greeting: 'Давай познакомимся' };
  const req = (await request(`/profiles/${b.id}/friend`, a, 'POST', greeting, 201)).body;
  await request(`/profiles/${b.id}/friend`, a, 'POST', greeting, 409);
  await request(`/friends/${req.id}`, a, 'PATCH', { accept: true }, 404);
  assert.equal((await request('/relationships/incoming', b)).body.items[0].greeting, greeting.greeting);
  const accepted = (await request(`/friends/${req.id}`, b, 'PATCH', { accept: true })).body;
  await request(`/friends/${req.id}`, b, 'PATCH', { accept: true }, 409);
  assert.equal((await request('/relationships/friends', a)).body.items.length, 1);
  const cid = accepted.conversationId;
  assert.equal((await request(`/chats/${cid}/contact`, a)).body.username, null);
  await request('/settings', b, 'PATCH', { shareFriend: true, confirmContact: false, notifications: ['FRIEND_ACCEPT'] });
  assert.equal((await request(`/chats/${cid}/contact`, a)).body.username, b.username);
  await request(`/profiles/${b.id}/reaction`, a, 'POST', { action: 'like' });
  assert.equal((await request(`/profiles/${a.id}/reaction`, b, 'POST', { action: 'like' })).body.conversationId, cid);
  assert.equal((await request('/chats', a)).body.items.length, 1);
});

test('Администратор открывает материалы жалобы с аудитом и может ограничить аккаунт', async () => {
  const { user: admin } = await newUser('Admin', adminTelegramId);
  const { user: reporter } = await newUser('Elena');
  const { user: subject } = await newUser('Fedor');
  await request('/profile', reporter, 'PUT', profile('Елена', (await image(reporter)).id));
  await request('/profile', subject, 'PUT', profile('Фёдор', (await image(subject)).id));
  await request(`/profiles/${subject.id}/reaction`, reporter, 'POST', { action: 'like' });
  const match = (await request(`/profiles/${reporter.id}/reaction`, subject, 'POST', { action: 'like' })).body;
  const photo = await image(subject, 'MESSAGE');
  const message = (await request(`/chats/${match.conversationId}/messages`, subject, 'POST', { text: '', clientId: randomUUID(), assetId: photo.id }, 201)).body;
  const report = (await request(`/profiles/${subject.id}/report`, reporter, 'POST', { reason: 'Спам', details: 'Проверка модерации', messageIds: [message.id] }, 201)).body;
  await request(`/admin/reports/${report.id}`, reporter, 'GET', undefined, 403);
  assert.equal((await request(`/admin/reports/${report.id}`, admin)).body.details, 'Проверка модерации');
  await request(`/admin/reports/${report.id}/media/${photo.id}`, reporter, 'GET', undefined, 403);
  await request(`/admin/reports/${report.id}/media/${photo.id}`, admin);
  await request(photo.url.slice(4), admin, 'GET', undefined, 404);
  const audit = (await request('/admin/audit', admin)).body.items;
  assert(audit.some((row: { target: string; action: string }) => row.target === report.id && row.action === 'VIEW_REPORT_EVIDENCE'));
  assert(audit.some((row: { target: string; action: string }) => row.target === report.id && row.action === 'VIEW_REPORT_PHOTO'));
  await request(`/admin/reports/${report.id}`, admin, 'PATCH', { state: 'RESOLVED' });
  await request(`/admin/users/${subject.id}`, admin, 'POST', { action: 'TEMP_BAN', hours: 1, reason: 'Проверка модерации' });
  await request('/me', subject, 'GET', undefined, 403);
  await request(`/admin/users/${subject.id}`, admin, 'POST', { action: 'UNBAN', reason: 'Проверка модерации' });
  await request('/me', subject);
  await request('/settings', reporter, 'PATCH', { notifications: ['ANNOUNCEMENT'] });
  const outbox = (await request('/admin/announcement', admin, 'POST', { text: 'Интеграционная проверка очереди' }, 201)).body;
  assert(outbox.count >= 1);
});
