import { BadRequestException } from '@nestjs/common';
import { db, lock } from './db';

const ticketFields = { id: true, kind: true, text: true, reply: true, assetId: true, createdAt: true } as const;
const subjects: Record<string, string> = { QUESTION: 'Вопрос пользователя', BUG: 'Сообщение о баге', IDEA: 'Предложение' };

export function listTickets(userId: string) {
  return db.supportTicket.findMany({ where: { userId }, take: 24, orderBy: { createdAt: 'desc' }, select: ticketFields });
}

export function createTicket(userId: string, value: { text: string; kind: string; assetId?: string }) {
  return db.$transaction(async tx => {
    await lock(tx, `profile:${userId}`);
    if (value.assetId && !await tx.asset.findFirst({
      where: { id: value.assetId, ownerId: userId, purpose: 'SUPPORT', supportTicket: null },
      select: { id: true },
    })) throw new BadRequestException('Скриншот недоступен');
    return tx.supportTicket.create({ data: { userId, ...value, mail: { create: {} } }, select: ticketFields });
  });
}

export async function deliverSupportMail(request = fetch, env = process.env) {
  const { SUPPORT_EMAIL: to, SUPPORT_FROM_EMAIL: from, RESEND_API_KEY: key, APP_URL: url } = env;
  if (!to || !from || !key || !url) return;
  const now = new Date();
  const rows = await db.supportMail.findMany({
    take: 12, where: { sentAt: null, nextAt: { lte: now } }, orderBy: { nextAt: 'asc' },
    include: { ticket: { select: ticketFields }, report: { select: { id: true } } },
  });
  for (const row of rows) {
    const retryDelay = Math.min(360, 5 * 2 ** Math.min(row.attempts, 7));
    const claimed = await db.supportMail.updateMany({
      where: { id: row.id, sentAt: null, nextAt: { lte: now } },
      data: { nextAt: new Date(Date.now() + retryDelay * 60_000), attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;
    const ticket = row.ticket;
    const view = ticket ? 'support' : 'reports';
    const subject = ticket ? subjects[ticket.kind] ?? subjects.QUESTION : 'Новая жалоба на модерацию';
    const adminLink = new URL('/admin', url);
    adminLink.searchParams.set('view', view);
    const text = [
      ticket?.text ?? 'Материалы жалобы доступны в защищённой панели Closer.',
      ticket?.assetId ? 'Скриншот доступен в панели.' : '',
      `Номер обращения: ${ticket?.id ?? row.report?.id}`,
      adminLink.toString(),
    ].filter(Boolean).join('\n\n');
    try {
      const response = await request('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `closer-${row.id}` },
        body: JSON.stringify({ from, to: [to], subject: `Closer — ${subject}`, text }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await db.supportMail.updateMany({ where: { id: row.id }, data: { sentAt: new Date() } });
    } catch {
      console.warn('Closer support email delivery failed. The queue will retry.');
    }
  }
}
